package ru.homesite.smsphone

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/**
 * Polls the sites for as long as it is enabled, each in its own thread: a hung one doesn't hold up the others.
 * The CPU and Wi-Fi are kept awake (Wi-Fi without its high-performance mode: when the mains is out the phone lives
 * on its battery, and that is when the SMS matter).
 */
class PollService : Service() {
    private lateinit var store: Store
    private val workers = mutableMapOf<Int, Worker>()      // main thread only
    private var wake: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    @SuppressLint("WakelockTimeout")
    override fun onCreate() {
        super.onCreate()
        store = Store(this)
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, "Работа утилиты", NotificationManager.IMPORTANCE_LOW))
        }
        startForeground(NOTE_ID, note(summary()))
        wake = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "HomeSite:sms").apply { acquire() }
        @Suppress("DEPRECATION")
        wifi = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
            .createWifiLock(WifiManager.WIFI_MODE_FULL, "HomeSite:sms").apply { acquire() }
        running = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!store.enabled) {
            stopSelf()
            return START_NOT_STICKY
        }
        scheduleWatchdog(this)
        syncWorkers()
        if (intent?.action == ACTION_NOW) workers.values.forEach { it.now() }
        return START_STICKY
    }

    /** One thread per site of the list; the settings of a site are read anew every round. */
    private fun syncWorkers() {
        val ids = store.sites.map { it.id }
        (workers.keys - ids.toSet()).forEach { workers.remove(it)?.finish(); links.remove(it) }
        ids.filter { it !in workers }.forEach { workers[it] = Worker(it).apply { start() } }
        getSystemService(NotificationManager::class.java).notify(NOTE_ID, note(summary()))
    }

    override fun onDestroy() {
        running = false
        workers.values.forEach { it.finish() }
        workers.clear()
        wifi?.release()
        wake?.release()
        super.onDestroy()
    }

    private inner class Worker(private val id: Int) : Thread("sms-poll-$id") {
        private val lock = Object()
        private var alive = true
        private var asked = false

        fun now() = synchronized(lock) { asked = true; lock.notifyAll() }
        fun finish() = synchronized(lock) { alive = false; lock.notifyAll() }

        override fun run() {
            while (synchronized(lock) { alive }) {
                val pause = synchronized(roundLock(id)) { if (synchronized(lock) { alive }) round() else 0 }
                synchronized(lock) {
                    val until = SystemClock.elapsedRealtime() + pause * 1000L
                    while (alive && !asked) {
                        val left = until - SystemClock.elapsedRealtime()
                        if (left <= 0) break
                        lock.wait(left)
                    }
                    asked = false
                }
            }
        }

        private fun round(): Int {
            val site = store.site(id) ?: return RETRY_S     // just deleted: finish() is on its way
            val before = links[id]
            val pause = try {
                // without the permission every SMS would burn its attempts: stay silent, the server raises its alarm
                if (!SmsSender.allowed(this@PollService)) throw ApiException("Телефону не разрешено отправлять СМС")
                val path = site.path ?: Api.findPath(site.server, site.key, site.pin).also { store.found(site, it) }
                val api = Api(site.server, site.key, site.pin, path)
                Poller(api, store.outbox(id), ::send) { store.log(site, it) }.round()
                    .also { show(Link(System.currentTimeMillis(), null)) }
            } catch (e: Exception) {    // whatever happens, the next round must come
                if (e is NotOurApi && site.path != null) store.found(site, null)    // the site moved its API: look again
                show(Link(before?.lastOk, (e as? ApiException)?.message ?: "Сбой утилиты: $e"))
                (e as? ApiException)?.retryAfter ?: RETRY_S
            }
            val error = links[id]?.error
            if (error != before?.error) store.log(site, error ?: "Связь с сервером есть")
            return pause
        }

        /** One SMS at a time, whatever site it is for. */
        private fun send(sms: Sms): Outcome = synchronized(SEND) { SmsSender(this@PollService).send(sms, store.simId) }

        private fun show(link: Link) = synchronized(lock) {
            if (!alive) return@synchronized
            links[id] = link
            getSystemService(NotificationManager::class.java).notify(NOTE_ID, note(summary()))
        }
    }

    private fun summary(): String {
        val sites = store.sites
        val all = Overall(sites, links)
        val last = all.lastOk
        return when {
            sites.isEmpty() -> "Добавьте сайт"
            all.allBad && sites.size == 1 -> links[sites[0].id]?.error ?: ""
            all.bad.isNotEmpty() -> "Не работает: " + all.bad.joinToString { it.title }
            last == null -> "Подключаюсь…"
            else -> "На связи, ${SimpleDateFormat("HH:mm", Locale.ROOT).format(Date(last))}"
        }
    }

    private fun note(text: String): Notification {
        @Suppress("DEPRECATION")
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return builder.setSmallIcon(R.drawable.ic_stat).setContentTitle(getString(R.string.app_name))
            .setContentText(text).setContentIntent(open).setOngoing(true).setShowWhen(false).build()
    }

    companion object {
        private const val CHANNEL = "poll"
        private const val NOTE_ID = 1
        private const val RETRY_S = 30
        private const val WATCHDOG_MS = 10 * 60_000L
        const val ACTION_NOW = "ru.homesite.smsphone.NOW"
        const val ACTION_WATCHDOG = "ru.homesite.smsphone.WATCHDOG"

        /** One round of a site at a time, even if the service is restarted while an SMS is being sent. */
        private val rounds = ConcurrentHashMap<Int, Any>()
        private fun roundLock(id: Int): Any = rounds.getOrPut(id) { Any() }
        private val SEND = Any()

        @Volatile var running = false
            private set
        /** By site id. */
        val links = ConcurrentHashMap<Int, Link>()

        /** Starts the service (or makes the running one poll right away). */
        fun start(context: Context, now: Boolean = true) {
            val intent = Intent(context, PollService::class.java).setAction(if (now) ACTION_NOW else null)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
        }

        fun stop(context: Context) {
            context.getSystemService(AlarmManager::class.java).cancel(watchdog(context))
            context.stopService(Intent(context, PollService::class.java))
            links.clear()
        }

        /** Brings the service back if the system has killed it; every start sets the next alarm. */
        private fun scheduleWatchdog(context: Context) {
            context.getSystemService(AlarmManager::class.java).setExactAndAllowWhileIdle(
                AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + WATCHDOG_MS, watchdog(context))
        }

        private fun watchdog(context: Context) = PendingIntent.getBroadcast(context, 0,
            Intent(context, StartReceiver::class.java).setAction(ACTION_WATCHDOG),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
}

/** The phone has booted, the app was updated, or the watchdog alarm went off. */
class StartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action !in ACTIONS) return
        if (Store(context).enabled) PollService.start(context, now = false)
    }

    private companion object {
        val ACTIONS = setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED, PollService.ACTION_WATCHDOG)
    }
}
