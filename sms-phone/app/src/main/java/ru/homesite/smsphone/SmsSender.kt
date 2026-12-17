package ru.homesite.smsphone

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.telephony.SmsManager
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

class SmsSender(private val context: Context) {

    /**
     * Sends and waits until the network has answered for every part (see [Outcome.of]). Not for the main thread.
     */
    fun send(sms: Sms, simId: Int): Outcome {
        return try {
            transmit(sms, manager(simId))
        } catch (e: RuntimeException) {     // a bad number, no telephony, a vendor's SMS guard
            Outcome(false, "телефон отказал: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    private fun transmit(sms: Sms, manager: SmsManager): Outcome {
        val parts = manager.divideMessage(sms.text)
        val left = CountDownLatch(parts.size)
        val out = AtomicInteger()
        val error = AtomicReference<String?>(null)
        // unguessable: another app must not report a part as sent
        val action = "${context.packageName}.SENT.${UUID.randomUUID()}"
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                if (resultCode == Activity.RESULT_OK) out.incrementAndGet()
                else error.compareAndSet(null, reason(resultCode, i))
                left.countDown()
            }
        }
        context.registerReceiver(receiver, IntentFilter(action))
        try {
            val intents = List(parts.size) { n ->
                PendingIntent.getBroadcast(context, n, Intent(action).setPackage(context.packageName),
                    PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE)
            }
            manager.sendMultipartTextMessage(sms.to, null, parts, ArrayList(intents), null)
            left.await(WAIT_S, TimeUnit.SECONDS)
            return Outcome.of(parts.size, out.get(), error.get(), WAIT_S)
        } finally {
            context.unregisterReceiver(receiver)
        }
    }

    /** The chosen SIM; if it is gone — the phone's own choice, else the first one («ask every time» can't ask here). */
    private fun manager(simId: Int): SmsManager {
        val sims = sims(context).map { it.subscriptionId }
        val preferred = SmsManager.getDefaultSmsSubscriptionId()
        val id = listOf(simId, preferred).firstOrNull { it in sims } ?: sims.firstOrNull()
        @Suppress("DEPRECATION")
        return if (id == null) SmsManager.getDefault() else SmsManager.getSmsManagerForSubscriptionId(id)
    }

    private fun reason(code: Int, intent: Intent) = when (code) {
        SmsManager.RESULT_ERROR_NO_SERVICE -> "нет сотовой сети"
        SmsManager.RESULT_ERROR_RADIO_OFF -> "сотовая связь выключена (режим полёта или нет SIM)"
        SmsManager.RESULT_ERROR_LIMIT_EXCEEDED -> "Android остановил: слишком много СМС подряд"
        SmsManager.RESULT_ERROR_GENERIC_FAILURE ->
            "сеть не приняла СМС (баланс, номер)" + intent.getIntExtra("errorCode", 0).let { if (it != 0) ", код $it" else "" }
        else -> "ошибка отправки, код $code"
    }

    companion object {
        const val ANY_SIM = -1
        private const val WAIT_S = 300L     // the server holds a message for 600 s

        fun granted(context: Context, permission: String) =
            context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

        fun allowed(context: Context) = granted(context, Manifest.permission.SEND_SMS)

        @SuppressLint("MissingPermission")
        fun sims(context: Context): List<SubscriptionInfo> {
            if (!granted(context, Manifest.permission.READ_PHONE_STATE)) return emptyList()
            return context.getSystemService(SubscriptionManager::class.java)?.activeSubscriptionInfoList.orEmpty()
        }
    }
}
