package ru.homesite.smsphone

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread

class MainActivity : Activity() {
    private lateinit var store: Store
    private val ui = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() { refresh(); ui.postDelayed(this, 1000) }
    }
    /** Results of the checks the user has just asked for, by site id. */
    private val checks = mutableMapOf<Int, Pair<String, Int>>()
    private var simIds = listOf(SmsSender.ANY_SIM)
    /** The sites and the log, read anew only when the preferences change: the screen is refreshed every second. */
    private var sites = emptyList<Site>()
    private var log = ""
    private var stale = true
    private val changed = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> stale = true }

    private fun text(id: Int) = findViewById<TextView>(id)
    private fun button(id: Int) = findViewById<Button>(id)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.main)
        store = Store(this)
        button(R.id.addSite).setOnClickListener { editSite(null) }
        button(R.id.toggle).setOnClickListener { toggle() }
        button(R.id.askPerms).setOnClickListener { askPermissions() }
        button(R.id.askBattery).setOnClickListener { askBattery() }
        button(R.id.huawei).setOnClickListener { openHuawei() }
        button(R.id.huawei).visibility = if (Build.MANUFACTURER.equals("huawei", true)) View.VISIBLE else View.GONE
    }

    override fun onResume() {
        super.onResume()
        store.listen(changed)
        stale = true
        if (store.enabled && !PollService.running) PollService.start(this)
        fillSims()
        tick.run()
    }

    override fun onPause() {
        ui.removeCallbacks(tick)
        store.unlisten(changed)
        super.onPause()
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        fillSims()
        if (maySend() && store.enabled) PollService.start(this)
        // «don't ask again»: only the system page of the app can grant it now
        if (!maySend() &&
            !shouldShowRequestPermissionRationale(Manifest.permission.SEND_SMS)) {
            open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
        }
    }

    // ── state ──

    private fun refresh() {
        if (stale) {
            stale = false
            sites = store.sites
            log = store.logLines().joinToString("\n").ifEmpty { "Пока пусто" }
        }
        val all = Overall(sites, PollService.links)
        val (state, color) = when {
            !store.enabled -> "Остановлено" to GRAY
            all.allBad -> "Не работает" to RED
            all.bad.isNotEmpty() -> "Работает, но не со всеми сайтами" to RED
            all.connecting -> "Подключаюсь…" to GRAY
            else -> "Работает" to GREEN
        }
        set(text(R.id.state), state)
        text(R.id.state).setTextColor(color)
        set(text(R.id.detail), when {
            sites.isEmpty() -> "Добавьте сайт: его адрес и ключ телефона"
            !store.enabled -> "СМС не отправляются"
            else -> ""
        })
        text(R.id.detail).visibility = if (text(R.id.detail).text.isEmpty()) View.GONE else View.VISIBLE
        button(R.id.toggle).isEnabled = store.enabled || sites.isNotEmpty()
        set(button(R.id.toggle), if (store.enabled) "Остановить" else "Запустить")
        fillSites(sites)
        val perms = maySend() && SmsSender.granted(this, Manifest.permission.READ_PHONE_STATE)
        button(R.id.askPerms).visibility = if (perms) View.GONE else View.VISIBLE
        button(R.id.askBattery).visibility = if (batteryFree()) View.GONE else View.VISIBLE
        text(R.id.setupTitle).visibility =
            if (perms && batteryFree() && button(R.id.huawei).visibility == View.GONE) View.GONE else View.VISIBLE
        set(text(R.id.log), log)
    }

    /** Only when it changes: setting the same text drops a selection in the log. */
    private fun set(view: TextView, value: String) { if (view.text.toString() != value) view.text = value }

    private fun maySend() = SmsSender.allowed(this)
    private fun batteryFree() = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

    // ── sites ──

    private fun fillSites(sites: List<Site>) {
        val list = findViewById<LinearLayout>(R.id.sites)
        while (list.childCount > sites.size) list.removeViewAt(list.childCount - 1)
        while (list.childCount < sites.size) layoutInflater.inflate(R.layout.site, list)
        sites.forEachIndexed { i, site ->
            val row = list.getChildAt(i)
            row.setOnClickListener { editSite(site.id) }
            set(row.findViewById(R.id.siteName), site.title)
            set(row.findViewById(R.id.siteUrl), site.server + if (site.server.startsWith("http://")) " (без шифрования)" else "")
            val (state, color) = siteState(site)
            row.findViewById<TextView>(R.id.siteState).let { set(it, state); it.setTextColor(color) }
        }
    }

    private fun siteState(site: Site): Pair<String, Int> {
        checks[site.id]?.let { return it }
        val link = PollService.links[site.id]
        val last = link?.lastOk?.let { SimpleDateFormat("dd.MM HH:mm:ss", Locale.ROOT).format(Date(it)) }
        return when {
            !store.enabled -> "Не опрашивается" to GRAY
            link == null -> "Подключаюсь…" to GRAY
            link.error != null -> link.error + (last?.let { "\nПоследняя связь: $it" } ?: "") to RED
            else -> "На связи, $last" to GREEN
        }
    }

    /** Adds a site ([id] == null) or changes one; the dialog stays open until the input is right. */
    private fun editSite(id: Int?) {
        val site = id?.let { store.site(it) ?: return }
        val view = layoutInflater.inflate(R.layout.edit_site, null)
        val name = view.findViewById<EditText>(R.id.name)
        val url = view.findViewById<EditText>(R.id.url)
        val key = view.findViewById<EditText>(R.id.key)
        if (site != null) {
            name.setText(site.name); url.setText(site.server); key.setText(site.key)
            site.pin?.let { view.findViewById<TextView>(R.id.cert).text = "Доверенный сертификат: ${it.take(23)}…" }
        }
        val dialog = AlertDialog.Builder(this).setTitle(if (site == null) "Новый сайт" else "Сайт «${site.title}»")
            .setView(view).setPositiveButton("Сохранить", null).setNegativeButton("Отмена", null)
            .apply { if (site != null) setNeutralButton("Удалить") { _, _ -> askDelete(site) } }
            .show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val server = Api.normalize(url.text.toString())
            val k = key.text.toString().trim()
            url.error = when {
                server == null -> "Адрес выглядит неправильно"
                store.sites.any { it.server == server && it.id != id } -> "Этот сайт уже есть в списке"
                else -> null
            }
            key.error = when {
                k.isEmpty() -> "Нужен ключ телефона (сайт: Настройки → СМС)"
                k.any { it.code !in 33..126 } -> "Только латинские буквы, цифры, «-» и «_»"
                else -> null
            }
            if (url.error != null || key.error != null) return@setOnClickListener
            val n = name.text.toString().trim()
            val saved = if (site == null) store.add(n, server!!, k)
                else (store.site(site.id) ?: site).edited(n, server!!, k).also(store::update)
            dialog.dismiss()
            check(saved.id)
        }
    }

    private fun askDelete(site: Site) {
        AlertDialog.Builder(this).setTitle("Удалить «${site.title}»?")
            .setMessage("Телефон перестанет отправлять СМС этого сайта.")
            .setPositiveButton("Удалить") { _, _ ->
                store.log(site, "Сайт удалён")
                store.delete(site.id)
                checks.remove(site.id)
                if (store.enabled) PollService.start(this)
                refresh()
            }
            .setNegativeButton("Отмена", null).show()
    }

    /** Pings the site and shows the outcome in its row for a while. */
    private fun check(id: Int) {
        val site = store.site(id) ?: return
        checks[id] = "Проверяю…" to GRAY
        refresh()
        thread {
            val outcome = runCatching { store.found(site, Api.findPath(site.server, site.key, site.pin)) }
            ui.post {
                val result = outcome.fold({ "Связь есть, ключ подходит" to GREEN }, { (it.message ?: "$it") to RED })
                checks[id] = result
                ui.postDelayed({ if (checks[id] === result) checks.remove(id) }, SHOW_CHECK_MS)
                if (store.enabled) PollService.start(this)
                if (isFinishing || isDestroyed) return@post
                refresh()
                (outcome.exceptionOrNull() as? CertException)?.let { askTrust(site, it) }
            }
        }
    }

    private fun askTrust(site: Site, e: CertException) {
        val head = if (e.pinned) "Сертификат сервера не тот, которому доверяли раньше. Если его не меняли, не соглашайтесь."
            else "У сервера собственный сертификат. Утилита запомнит его и будет доверять только ему."
        AlertDialog.Builder(this).setTitle("Доверять «${site.title}»?")
            .setMessage("$head\n\nОтпечаток SHA-256:\n${e.fingerprint}")
            .setPositiveButton("Доверять") { _, _ ->
                store.site(site.id)?.takeIf { it.server == site.server }?.let {
                    store.update(it.copy(pin = e.fingerprint))
                    check(it.id)
                }
            }
            .setNegativeButton("Отмена", null).show()
    }

    private fun toggle() {
        if (store.enabled) {
            store.enabled = false
            PollService.stop(this)
            store.log("Остановлено")
        } else {
            store.enabled = true
            store.log("Запущено")
            PollService.start(this)
            if (!maySend()) askPermissions()
        }
        refresh()
    }

    // ── SIM ──

    private fun fillSims() {
        val sims = SmsSender.sims(this)
        simIds = listOf(SmsSender.ANY_SIM) + sims.map { it.subscriptionId }
        val names = listOf("Как в настройках телефона") + sims.map { "SIM ${it.simSlotIndex + 1}: ${it.displayName}" }
        findViewById<Spinner>(R.id.sim).apply {
            onItemSelectedListener = null
            adapter = ArrayAdapter(this@MainActivity, android.R.layout.simple_spinner_dropdown_item, names)
            setSelection(simIds.indexOf(store.simId).coerceAtLeast(0), false)
            onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onItemSelected(p: AdapterView<*>?, v: View?, position: Int, id: Long) {
                    // not on the first call for an absent SIM: it may be back after the next boot
                    if (position > 0 || store.simId in simIds) store.simId = simIds[position]
                }
                override fun onNothingSelected(p: AdapterView<*>?) = Unit
            }
        }
    }

    // ── permissions ──

    private fun askPermissions() =
        requestPermissions(arrayOf(Manifest.permission.SEND_SMS, Manifest.permission.READ_PHONE_STATE), 1)

    @SuppressLint("BatteryLife")    // not a Play app; without it Doze cuts the network when the mains is out
    private fun askBattery() {
        if (!open(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))) {
            open(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    /** EMUI closes apps on screen lock unless they are «protected»; the page moved between versions. */
    private fun openHuawei() {
        val pages = listOf("optimize.process.ProtectActivity", "startupmgr.ui.StartupNormalAppListActivity")
        val opened = pages.any {
            open(Intent().setComponent(ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.$it")))
        }
        if (!opened) Toast.makeText(this, "Откройте: Настройки → Дополнительно → Батарея → Защищённые приложения",
            Toast.LENGTH_LONG).show()
    }

    private fun open(intent: Intent): Boolean = try {
        startActivity(intent); true
    } catch (e: ActivityNotFoundException) { false } catch (e: SecurityException) { false }

    private companion object {
        const val SHOW_CHECK_MS = 5_000L
        const val GREEN = 0xFF15803D.toInt()
        const val RED = 0xFFB91C1C.toInt()
        const val GRAY = 0xFF4B5563.toInt()
    }
}
