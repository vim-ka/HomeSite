package ru.homesite.smsphone

import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

data class Sms(val id: Long, val to: String, val text: String)
data class Next(val sms: Sms?, val pollAfter: Int)
data class Ping(val queue: Int, val quiet: Boolean, val pollAfter: Int)

/** Anything that went wrong talking to the server; the message is shown to the user as is. */
open class ApiException(message: String, val retryAfter: Int = 30) : Exception(message)

/** Something else answers at this address. */
class NotOurApi : ApiException("По этому адресу нет API для СМС")

/** The server's certificate is neither pinned nor issued by a known authority: the user decides ([pinned] — it replaced the trusted one). */
class CertException(val fingerprint: String, val pinned: Boolean) :
    ApiException(if (pinned) "Сертификат сервера сменился" else "Сертификат сервера не подтверждён")

/**
 * The phone API: HomeSite (backend/app/api/v1/sms.py) and LiteEnglishSite (tracker/views_sms_api.py) speak the same
 * contract at different paths; they differ in the body of errors.
 */
interface SmsApi {
    val server: String
    fun ping(): Ping
    fun next(): Next
    /** False if the server doesn't know this message. */
    fun done(id: Long, ok: Boolean, error: String?): Boolean
}

class Api(override val server: String, private val key: String, private val pin: String?,
          private val path: String = PATHS[0]) : SmsApi {

    override fun ping(): Ping {
        val o = json(call("GET", "/ping").also(::expectOk))
        return Ping(o.getInt("queue"), o.getBoolean("quiet"), o.getInt("poll_after"))
    }

    override fun next(): Next {
        val r = call("GET", "/next")
        if (r.code == 204) return Next(null, r.pollAfter ?: DEFAULT_POLL_S)
        expectOk(r)
        val o = json(r)
        return Next(Sms(o.getLong("id"), o.getString("to"), o.getString("text")), o.getInt("poll_after"))
    }

    override fun done(id: Long, ok: Boolean, error: String?): Boolean {
        val body = JSONObject().put("id", id).put("ok", ok)
        if (error != null) body.put("error", error)
        val r = call("POST", "/done", body.toString())
        // HomeSite answers 404 also while SMS is switched off — then the report must wait
        if (r.code == 404 && (field(r, "detail")?.startsWith("Нет такой СМС") == true || field(r, "error") == "not found")) {
            return false
        }
        expectOk(r)
        return true
    }

    private class Reply(val code: Int, val body: String, val pollAfter: Int?, val location: String?)

    private fun json(r: Reply): JSONObject =
        try { JSONObject(r.body) } catch (e: JSONException) { throw NotOurApi() }

    private fun field(r: Reply, name: String): String? =
        try { JSONObject(r.body).optString(name).ifEmpty { null } } catch (e: JSONException) { null }

    private fun expectOk(r: Reply) {
        if (r.code == 200) return
        throw when (r.code) {
            401 -> ApiException("Сервер не принял ключ телефона", SLOW_RETRY_S)
            404 -> field(r, "detail")?.takeIf { it != "Not Found" }?.let { ApiException(it) } ?: NotOurApi()
            429 -> ApiException("Сервер просит подождать: слишком много запросов", SLOW_RETRY_S)
            in 300..399 -> ApiException("Сервер перенаправляет на другой адрес" +
                (r.location?.let { ": $it" } ?: "") + ". Укажите его")
            else -> ApiException("Сервер ответил ошибкой ${r.code}")
        }
    }

    private fun call(verb: String, method: String, body: String? = null): Reply {
        var trust: PinTrust? = null
        val conn = URL("$server$path$method").openConnection() as HttpURLConnection
        try {
            if (conn is HttpsURLConnection) {
                val (t, factory) = tls(pin)
                trust = t.also { it.forget() }
                conn.sslSocketFactory = factory
                // a pinned certificate identifies the server by itself, whatever name is in it
                if (pin != null) conn.setHostnameVerifier { _, _ -> true }
            }
            conn.requestMethod = verb
            conn.connectTimeout = TIMEOUT_MS
            conn.readTimeout = TIMEOUT_MS
            conn.instanceFollowRedirects = false    // the key must not follow a redirect elsewhere
            conn.useCaches = false
            conn.setRequestProperty("X-SMS-Key", key)
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("Connection", "close")
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                conn.outputStream.use { it.write(body.toByteArray()) }
            }
            val code = conn.responseCode
            val stream = if (code >= 400) conn.errorStream else conn.inputStream
            val text = stream?.use { it.readBytes().toString(Charsets.UTF_8) } ?: ""
            return Reply(code, text, conn.getHeaderField("X-Poll-After")?.toIntOrNull(),
                conn.getHeaderField("Location"))
        } catch (e: IOException) {
            trust?.rejected?.let { throw CertException(it, pin != null) }
            throw ApiException(reason(e))
        } finally {
            conn.disconnect()
        }
    }

    private fun reason(e: IOException) = when (e) {
        is UnknownHostException -> "Адрес сервера не найден"
        is SocketTimeoutException -> "Сервер не отвечает"
        is ConnectException, is NoRouteToHostException -> "Нет связи с сервером (Wi‑Fi?)"
        is SSLPeerUnverifiedException -> "Сертификат выдан на другое имя: укажите адрес сайта так, как в сертификате " +
            "(обычно по имени, а не по IP)"
        is SSLException -> "Не удалось установить защищённое соединение"
        else -> "Ошибка связи: ${e.message ?: e.javaClass.simpleName}"
    }

    companion object {
        const val DEFAULT_POLL_S = 60
        private const val TIMEOUT_MS = 15_000
        private const val SLOW_RETRY_S = 300      // a wrong key won't fix itself, and sites count such requests

        /** One per pin: a new TLS context every minute would cost a full handshake each time. */
        private val contexts = ConcurrentHashMap<String, Pair<PinTrust, SSLSocketFactory>>()

        private fun tls(pin: String?) = contexts.getOrPut(pin ?: "") {
            val trust = PinTrust(pin)
            trust to SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }.socketFactory
        }

        /** Where the API lives: HomeSite, LiteEnglishSite. */
        val PATHS = listOf("/api/v1/sms", "/api/sms")

        /** Finds the API's path on the server; throws what stands in the way. */
        fun findPath(server: String, key: String, pin: String?): String {
            for (path in PATHS) {
                try { Api(server, key, pin, path).ping(); return path } catch (e: NotOurApi) { continue }
            }
            throw NotOurApi()
        }

        /** «192.168.55.10/» → «https://192.168.55.10»; null if it isn't an address. */
        fun normalize(input: String): String? {
            var s = input.trim()
            if (s.isEmpty()) return null
            if (!s.contains("://")) s = "https://$s"
            val url = try { URL(s) } catch (e: IOException) { return null }
            val scheme = url.protocol.lowercase()
            if (scheme != "http" && scheme != "https") return null
            if (url.host.isNullOrEmpty() || url.host.any { it.isWhitespace() } || url.userInfo != null) return null
            return "$scheme://${url.host.lowercase()}" + if (url.port != -1) ":${url.port}" else ""
        }
    }
}

/**
 * Trusts exactly the pinned certificate; without a pin — the well-known authorities. Remembers what it [rejected]
 * in the calling thread: one instance serves every site with the same pin.
 */
class PinTrust(private val pin: String?) : X509TrustManager {
    private val last = ThreadLocal<String?>()
    val rejected: String? get() = last.get()
    fun forget() = last.set(null)

    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
        val print = fingerprint(chain[0])
        if (pin != null) {
            if (print == pin) return
            last.set(print)
            throw CertificateException("not the pinned certificate")
        }
        try {
            system.checkServerTrusted(chain, authType)
        } catch (e: CertificateException) {
            try {
                bundled.checkServerTrusted(chain, authType)
            } catch (e: CertificateException) {
                last.set(print)
                throw e
            }
        }
    }

    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = throw CertificateException()
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()

    companion object {
        private fun manager(store: KeyStore?) = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
            .apply { init(store) }.trustManagers.filterIsInstance<X509TrustManager>().first()

        private val system by lazy { manager(null) }

        /** Let's Encrypt's roots: Android before 7.1.1 doesn't know them. */
        private val bundled by lazy {
            val store = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null, null) }
            for (name in listOf("isrg_root_x1", "isrg_root_x2")) {
                val cert = PinTrust::class.java.getResourceAsStream("/roots/$name.pem")!!
                    .use { CertificateFactory.getInstance("X.509").generateCertificate(it) }
                store.setCertificateEntry(name, cert)
            }
            manager(store)
        }

        /** SHA-256, the way `openssl x509 -fingerprint -sha256` prints it. */
        fun fingerprint(cert: X509Certificate): String =
            MessageDigest.getInstance("SHA-256").digest(cert.encoded).joinToString(":") { "%02X".format(it) }
    }
}
