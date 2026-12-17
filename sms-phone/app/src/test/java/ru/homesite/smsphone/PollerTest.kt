package ru.homesite.smsphone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class PollerTest {
    private class FakeApi(override val server: String = "https://home") : SmsApi {
        val queue = ArrayDeque<Sms>()
        val calls = mutableListOf<String>()
        var doneFails = false
        var known = true
        var poll = 60
        override fun ping() = Ping(queue.size, false, poll)
        override fun next(): Next { calls += "next"; return Next(queue.removeFirstOrNull(), poll) }
        override fun done(id: Long, ok: Boolean, error: String?): Boolean {
            if (doneFails) throw ApiException("down")
            calls += "done $id $ok $error"
            return known
        }
    }

    private class Memory(var report: Report? = null) : Outbox {
        val saved = mutableListOf<Report?>()
        override fun load() = report
        override fun save(report: Report?) { this.report = report; saved += report }
    }

    private val api = FakeApi()
    private val box = Memory()
    private val sent = mutableListOf<Sms>()
    private val log = mutableListOf<String>()
    private fun poller(outcome: Outcome = Outcome(true)) = Poller(api, box, { sent += it; outcome }, { log += it })

    @Test fun sendsAndReports() {
        api.queue += Sms(7, "+7900", "Авария")
        assertEquals(Poller.AFTER_SMS_S, poller().round())
        assertEquals(listOf(Sms(7, "+7900", "Авария")), sent)
        assertEquals(listOf("next", "done 7 true null"), api.calls)
        assertNull(box.report)
    }

    @Test fun reportsWhyItFailed() {
        api.queue += Sms(7, "+7900", "x")
        poller(Outcome(false, "нет сети")).round()
        assertEquals("done 7 false нет сети", api.calls.last())
    }

    @Test fun emptyQueueWaitsAsToldWithinLimits() {
        assertEquals(60, poller().round())
        api.poll = 1
        assertEquals(Poller.MIN_POLL_S, poller().round())
        api.poll = 99_999
        assertEquals(Poller.MAX_POLL_S, poller().round())
    }

    /** The connection drops right after sending: the SMS must not go twice, the report goes first. */
    @Test fun lostReportIsDeliveredBeforeTheNextSms() {
        api.queue += listOf(Sms(1, "+7900", "a"), Sms(2, "+7900", "b"))
        api.doneFails = true
        assertThrows(ApiException::class.java) { poller().round() }
        assertEquals(Report("https://home", 1, true, null), box.report)
        assertThrows(ApiException::class.java) { poller().round() }
        assertEquals(listOf("next"), api.calls)         // no new SMS while the report is stuck
        api.doneFails = false
        poller().round()
        assertEquals(listOf("next", "done 1 true null", "next", "done 2 true null"), api.calls)
        assertEquals(listOf(1L, 2L), sent.map { it.id })
    }

    @Test fun reportForAnotherServerIsDropped() {
        box.report = Report("http://stand", 5, true, null)
        poller().round()
        assertEquals(listOf("next"), api.calls)
        assertNull(box.report)
    }

    @Test fun unknownMessageDoesNotBlockTheQueue() {
        box.report = Report("https://home", 5, true, null)
        api.known = false
        poller().round()
        assertEquals(listOf("done 5 true null", "next"), api.calls)
        assertNull(box.report)
    }

    /** The app is killed while the SMS goes out: the server hears «sent, but unsure» and doesn't send it again. */
    @Test fun aMarkIsOnDiskWhileSending() {
        api.queue += Sms(7, "+79001234567", "x")
        var during: Report? = null
        Poller(api, box, { during = box.report; Outcome(true) }, {}).round()
        assertEquals(Report("https://home", 7, true, Poller.UNKNOWN), during)

        box.report = during     // what the next start finds
        poller().round()
        assertEquals("done 7 true ${Poller.UNKNOWN}", api.calls[2])
        assertNull(box.report)
    }

    @Test fun partlySentIsReportedAsSentWithANote() {
        api.queue += Sms(7, "+79001234567", "x")
        poller(Outcome.of(2, 1, "нет сотовой сети", 300)).round()
        assertEquals("done 7 true ушло частей: 1 из 2, нет сотовой сети", api.calls.last())
        assertEquals("СМС №7 на +7900***4567 отправлена, но ушло частей: 1 из 2, нет сотовой сети: x", log.last())
    }

    @Test fun outcomeOfTheParts() {
        assertEquals(Outcome(true), Outcome.of(2, 2, null, 300))
        assertEquals(Outcome(true, "ушло частей: 1 из 2, остальные не подтверждены за 300 с"), Outcome.of(2, 1, null, 300))
        assertEquals(Outcome(false, "нет сети"), Outcome.of(2, 0, "нет сети", 300))
        assertEquals(Outcome(false, "за 300 с сеть не подтвердила отправку"), Outcome.of(1, 0, null, 300))
    }

    @Test fun numbersAreMaskedInTheLog() {
        assertEquals("+7900***4567", Poller.mask("+79001234567"))
        assertEquals("900", Poller.mask("900"))
    }
}
