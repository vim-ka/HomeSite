package ru.homesite.smsphone

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Settings, the sites, their undelivered reports and the log, in the app's private preferences. */
@SuppressLint("ApplySharedPref")    // the report must be on disk before we go on
class Store(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("sms", Context.MODE_PRIVATE)

    init { synchronized(LOCK) { migrate() } }

    /** Called on the main thread after any change; the preferences hold the listener weakly — keep a reference. */
    fun listen(listener: SharedPreferences.OnSharedPreferenceChangeListener) =
        prefs.registerOnSharedPreferenceChangeListener(listener)
    fun unlisten(listener: SharedPreferences.OnSharedPreferenceChangeListener) =
        prefs.unregisterOnSharedPreferenceChangeListener(listener)

    var enabled: Boolean
        get() = prefs.getBoolean("enabled", false)
        set(v) { prefs.edit().putBoolean("enabled", v).commit() }
    var simId: Int
        get() = prefs.getInt("sim", SmsSender.ANY_SIM)
        set(v) { prefs.edit().putInt("sim", v).commit() }

    // ── sites ──

    val sites: List<Site> get() = Site.fromJson(prefs.getString("sites", "[]")!!)
    fun site(id: Int): Site? = sites.find { it.id == id }

    /** Ids are never reused: a late report of a deleted site must not reach a new one. */
    fun add(name: String, server: String, key: String): Site = synchronized(LOCK) {
        val id = prefs.getInt("nextId", 1)
        val site = Site(id, name, server, key)
        prefs.edit().putInt("nextId", id + 1).putString("sites", Site.toJson(sites + site)).commit()
        site
    }

    fun update(site: Site): Unit = synchronized(LOCK) {
        prefs.edit().putString("sites", Site.toJson(sites.map { if (it.id == site.id) site else it })).commit()
    }

    /** The API has been found on the site, or [path] null — it has to be looked for again (unless the address was changed meanwhile). */
    fun found(site: Site, path: String?): Unit = synchronized(LOCK) {
        site(site.id)?.takeIf { it.server == site.server }?.let { update(it.copy(path = path)) }
    }

    fun delete(id: Int): Unit = synchronized(LOCK) {
        prefs.edit().putString("sites", Site.toJson(sites.filter { it.id != id })).remove("report.$id").commit()
    }

    fun outbox(id: Int) = object : Outbox {
        override fun load(): Report? = prefs.getString("report.$id", null)?.let {
            val o = JSONObject(it)
            Report(o.getString("server"), o.getLong("id"), o.getBoolean("ok"), if (o.has("error")) o.getString("error") else null)
        }

        override fun save(report: Report?): Unit = synchronized(LOCK) {
            val text = report?.takeIf { site(id) != null }?.let {
                JSONObject().put("server", it.server).put("id", it.id).put("ok", it.ok).putOpt("error", it.error).toString()
            }
            prefs.edit().putString("report.$id", text).commit()
        }
    }

    /** Version 1.0 knew one server. */
    private fun migrate() {
        val server = prefs.getString("server", null) ?: return
        val site = Site(1, "", server, prefs.getString("key", "")!!, prefs.getString("pin", null))
        prefs.edit().putString("sites", Site.toJson(listOf(site))).putInt("nextId", 2)
            .putString("report.1", prefs.getString("report", null))
            .remove("server").remove("key").remove("pin").remove("report").commit()
    }

    // ── log ──

    fun log(text: String): Unit = synchronized(LOCK) {
        val lines = logLines()
        val line = SimpleDateFormat("dd.MM HH:mm", Locale.ROOT).format(Date()) + "  " + text
        prefs.edit().putString("log", JSONArray(listOf(line) + lines.take(LOG_SIZE - 1)).toString()).apply()
    }

    /** With one site its name in every line would only be noise. */
    fun log(site: Site, text: String) = log(if (sites.size > 1) "${site.title}: $text" else text)

    /** Newest first. */
    fun logLines(): List<String> {
        val a = JSONArray(prefs.getString("log", "[]"))
        return List(a.length()) { a.getString(it) }
    }

    private companion object {
        const val LOG_SIZE = 100
        val LOCK = Any()
    }
}
