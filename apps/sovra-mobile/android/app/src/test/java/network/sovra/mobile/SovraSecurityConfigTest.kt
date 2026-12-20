package network.sovra.mobile

import network.sovra.mobile.net.SovraHttpBridge
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SovraSecurityConfigTest {
    @Test
    fun normalizePinTokensStripsPrefixesAndWhitespace() {
        val raw = "sha256/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=, BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="
        val pins = SovraHttpBridge.normalizePinTokens(raw)
        assertEquals(2, pins.size)
        assertTrue(pins.contains("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="))
        assertTrue(pins.contains("BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="))
    }

    @Test
    fun certificatePinnerBuildsWithoutCrash() {
        val pinner = SovraHttpBridge.buildOkHttpCertificatePinner()
        assertTrue(pinner != null)
    }
}
