package ru.homesite.smsphone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SiteTest {
    private val home = Site(1, "Дом", "https://192.168.55.10", "k1", "AA:BB", "/api/sms")

    @Test fun savedAndRead() {
        val sites = listOf(home, Site(4, "", "http://10.0.0.2:8080", "k2"))
        assertEquals(sites, Site.fromJson(Site.toJson(sites)))
        assertEquals(emptyList<Site>(), Site.fromJson("[]"))
    }

    @Test fun titleWithoutANameIsTheHost() {
        assertEquals("Дом", home.title)
        assertEquals("192.168.55.10", home.copy(name = "").title)
    }

    @Test fun certificateIsForgottenWithTheAddress() {
        assertEquals("AA:BB", home.edited("Дача", home.server, "k9").pin)
        assertNull(home.edited("Дом", "https://192.168.55.11", "k1").pin)
        assertNull(home.edited("Дом", "https://192.168.55.11", "k1").path)
    }
}
