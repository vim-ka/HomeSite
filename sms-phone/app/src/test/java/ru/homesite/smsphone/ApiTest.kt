package ru.homesite.smsphone

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ApiTest {
    private var server: MockWebServer? = null

    @After fun stop() { server?.shutdown() }

    private fun serve(code: Int, body: String, headers: Map<String, String> = emptyMap(), cert: HeldCertificate? = null): String {
        val s = MockWebServer().also { server = it }
        if (cert != null) {
            s.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        }
        s.enqueue(MockResponse().setResponseCode(code).setBody(body).apply { headers.forEach { (k, v) -> addHeader(k, v) } })
        s.start()
        return "${if (cert != null) "https" else "http"}://127.0.0.1:${s.port}"
    }

    private fun message(block: () -> Unit) = assertThrows(ApiException::class.java) { block() }.message

    @Test fun nextSms() {
        val url = serve(200, """{"id":12,"to":"+79000000000","text":"Нет света","poll_after":60}""")
        assertEquals(Next(Sms(12, "+79000000000", "Нет света"), 60), Api(url, "secret", null).next())
        val r = server!!.takeRequest()
        assertEquals("GET /api/v1/sms/next", "${r.method} ${r.path}")
        assertEquals("secret", r.getHeader("X-SMS-Key"))
    }

    @Test fun emptyQueue() {
        val url = serve(204, "", headers = mapOf("X-Poll-After" to "45"))
        assertEquals(Next(null, 45), Api(url, "k", null).next())
    }

    @Test fun doneSendsTheReport() {
        val url = serve(200, """{"ok":true,"poll_after":60}""")
        assertTrue(Api(url, "k", null).done(3, false, "нет сети"))
        val r = server!!.takeRequest()
        assertEquals("POST /api/v1/sms/done", "${r.method} ${r.path}")
        val sent = JSONObject(r.body.readUtf8())
        assertEquals(3, sent.getInt("id")); assertFalse(sent.getBoolean("ok")); assertEquals("нет сети", sent.getString("error"))
    }

    @Test fun doneForAnUnknownSms() {
        assertFalse(Api(serve(404, """{"detail":"Нет такой СМС для этого ключа"}"""), "k", null).done(3, true, null))
    }

    /** LiteEnglishSite: the same contract at another path, another body of errors. */
    @Test fun liteEnglishSite() {
        val url = serve(404, "<html>")      // /api/v1/sms — its ordinary «page not found»
        server!!.enqueue(MockResponse().setBody("""{"mode":"live","queue":0,"quiet":true,"poll_after":900}"""))
        server!!.enqueue(MockResponse().setResponseCode(404).setBody("""{"error":"not found"}"""))
        val path = Api.findPath(url, "k", null)
        assertEquals("/api/sms", path)
        assertFalse(Api(url, "k", null, path).done(9, true, null))
        assertEquals(listOf("/api/v1/sms/ping", "/api/sms/ping", "/api/sms/done"), List(3) { server!!.takeRequest().path })
    }

    @Test fun wrongKeyIsRetriedRarely() {
        val e = assertThrows(ApiException::class.java) { Api.findPath(serve(401, """{"error":"unauthorized"}"""), "k", null) }
        assertEquals("Сервер не принял ключ телефона", e.message)
        assertEquals(300, e.retryAfter)
    }

    /** SMS switched off in the settings also answers 404: the report must be kept, not dropped. */
    @Test fun doneWhileSmsIsSwitchedOff() {
        val api = Api(serve(404, """{"detail":"Отправка СМС выключена"}"""), "k", null)
        assertEquals("Отправка СМС выключена", message { api.done(3, true, null) })
    }

    @Test fun plainErrors() {
        assertEquals("Сервер не принял ключ телефона", message { Api(serve(401, "{}"), "k", null).next() })
        stop()
        assertEquals(NotOurApi().message, message { Api(serve(200, "<html>"), "k", null).ping() })
        stop()
        assertEquals("Сервер ответил ошибкой 502", message { Api(serve(502, "<html>"), "k", null).next() })
    }

    @Test fun redirectIsNotFollowed() {
        val url = serve(301, "", headers = mapOf("Location" to "http://127.0.0.1:1/"))
        assertTrue(message { Api(url, "k", null).next() }!!.contains("http://127.0.0.1:1/"))
    }

    @Test fun normalize() {
        assertEquals("https://192.168.55.10", Api.normalize(" 192.168.55.10/ "))
        assertEquals("http://192.168.1.5:8080", Api.normalize("HTTP://192.168.1.5:8080/api/v1/sms/next"))
        assertNull(Api.normalize("")); assertNull(Api.normalize("ftp://x")); assertNull(Api.normalize("мой сервер"))
    }

    // ── self-signed certificate ──

    private val cert = HeldCertificate.Builder().commonName("homesite.local").build()
    private val print = PinTrust.fingerprint(cert.certificate)

    @Test fun unknownCertificateIsShownToTheUser() {
        val e = assertThrows(CertException::class.java) { Api(serve(204, "", cert = cert), "k", null).next() }
        assertEquals(print, e.fingerprint)
        assertFalse(e.pinned)
        assertEquals(0, server!!.requestCount)      // the key was not sent
    }

    @Test fun pinnedCertificateIsTrusted() {
        assertNull(Api(serve(204, "", cert = cert), "k", print).next().sms)
    }

    @Test fun anotherCertificateIsRejected() {
        val e = assertThrows(CertException::class.java) { Api(serve(204, "", cert = cert), "k", print.reversed()).next() }
        assertTrue(e.pinned)
        assertEquals(0, server!!.requestCount)
    }
}
