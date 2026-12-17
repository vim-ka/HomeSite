package ru.homesite.smsphone

import org.json.JSONArray
import org.json.JSONObject
import java.net.URL

/** A site the phone sends SMS for, with its own key and certificate; [path] — where its API is, null until found. */
data class Site(val id: Int, val name: String, val server: String, val key: String, val pin: String? = null,
                val path: String? = null) {
    val title: String get() = name.ifEmpty { URL(server).host }

    /** The certificate and the path belong to the address: another address has to be checked anew. */
    fun edited(name: String, server: String, key: String) =
        if (server == this.server) copy(name = name, key = key) else Site(id, name, server, key)

    companion object {
        fun toJson(sites: List<Site>): String = JSONArray(sites.map {
            JSONObject().put("id", it.id).put("name", it.name).put("server", it.server).put("key", it.key)
                .putOpt("pin", it.pin).putOpt("path", it.path)
        }).toString()

        fun fromJson(text: String): List<Site> {
            val a = JSONArray(text)
            return List(a.length()) {
                val o = a.getJSONObject(it)
                Site(o.getInt("id"), o.getString("name"), o.getString("server"), o.getString("key"),
                    if (o.has("pin")) o.getString("pin") else null, if (o.has("path")) o.getString("path") else null)
            }
        }
    }
}

/** What the screen and the notification show about a site. */
data class Link(val lastOk: Long?, val error: String?)

/** All the sites together; the screen and the notification word it each in their own way. */
class Overall(sites: List<Site>, links: Map<Int, Link>) {
    val bad: List<Site> = sites.filter { links[it.id]?.error != null }
    val allBad: Boolean = bad.isNotEmpty() && bad.size == sites.size
    val connecting: Boolean = sites.any { links[it.id] == null }
    val lastOk: Long? = sites.mapNotNull { links[it.id]?.lastOk }.maxOrNull()
}
