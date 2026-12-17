package ru.homesite.smsphone

/** What became of a message; kept on disk until the server has taken it. */
data class Report(val server: String, val id: Long, val ok: Boolean, val error: String?)

/** The phone's verdict on one SMS: [ok] — don't send it again; [note] — why not, or what is uncertain about it. */
data class Outcome(val ok: Boolean, val note: String? = null) {
    companion object {
        /**
         * [sent] of [parts] confirmed by the network, [error] — the first refusal. A long SMS goes in parts: once one
         * of them is out, a retry would bring a fragment and then the whole text again, so it counts as sent, with a note.
         */
        fun of(parts: Int, sent: Int, error: String?, waitS: Long): Outcome = when {
            sent == parts -> Outcome(true)
            sent > 0 -> Outcome(true, "ушло частей: $sent из $parts, " + (error ?: "остальные не подтверждены за $waitS с"))
            error != null -> Outcome(false, error)
            else -> Outcome(false, "за $waitS с сеть не подтвердила отправку")
        }
    }
}

interface Outbox {
    fun load(): Report?
    fun save(report: Report?)
}

/**
 * One round: hand over the report the server hasn't got yet, take the next SMS, send it, report.
 * The server leases a message for 10 minutes and hands it out again without a report, so an undelivered report
 * always goes before asking for the next SMS — otherwise a lost connection would send the same SMS twice.
 */
class Poller(
    private val api: SmsApi,
    private val outbox: Outbox,
    /** Sends and waits for the outcome. */
    private val send: (Sms) -> Outcome,
    private val log: (String) -> Unit,
) {
    /** Seconds until the next round. */
    fun round(): Int {
        outbox.load()?.let(::deliver)
        val next = api.next()
        val sms = next.sms ?: return next.pollAfter.coerceIn(MIN_POLL_S, MAX_POLL_S)
        // if the app dies while sending, this is what the server hears: the SMS has most likely gone, a second
        // copy is worse than a doubt
        outbox.save(Report(api.server, sms.id, true, UNKNOWN))
        val outcome = send(sms)
        val report = Report(api.server, sms.id, outcome.ok, outcome.note)
        outbox.save(report)
        val head = "СМС №${sms.id} на ${mask(sms.to)}"
        log(when {
            !outcome.ok -> "$head не ушла: ${outcome.note}"
            outcome.note != null -> "$head отправлена, но ${outcome.note}: ${sms.text}"
            else -> "$head отправлена: ${sms.text}"
        })
        deliver(report)
        return AFTER_SMS_S      // there may be more in the queue
    }

    private fun deliver(report: Report) {
        // a report for another server (the address was changed): the same number there is a different SMS
        if (report.server == api.server && !api.done(report.id, report.ok, report.error)) {
            log("Сервер не знает СМС №${report.id}")
        }
        if (report.error == UNKNOWN) log("СМС №${report.id}: утилита перезапустилась во время отправки, повторять не будем")
        outbox.save(null)
    }

    companion object {
        const val MIN_POLL_S = 10
        const val MAX_POLL_S = 3600     // LiteEnglishSite asks for rare polls in quiet hours
        const val AFTER_SMS_S = 3
        const val UNKNOWN = "результат неизвестен: утилита перезапустилась во время отправки"

        /** «+79001234567» → «+7900***4567»: the log is seen by anyone holding the phone. */
        fun mask(phone: String): String =
            if (phone.length < 9) phone else phone.take(5) + "*".repeat(phone.length - 9) + phone.takeLast(4)
    }
}
