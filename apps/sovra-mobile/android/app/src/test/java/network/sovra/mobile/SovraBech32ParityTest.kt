package network.sovra.mobile

import network.sovra.mobile.security.SovraBech32
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * Cross-runtime BIP-0173 Cosmos Bech32 golden vector parity test.
 * Matches Go `experimental/sovra-cosmos/app/bech32_parity_test.go` and
 * TypeScript `tests/security/sovra-coin-phase2-pou-and-bech32.test.ts`.
 */
class SovraBech32ParityTest {
    private fun hexToBytes(hex: String): ByteArray =
        ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    private fun bytesToHex(bytes: ByteArray): String =
        bytes.joinToString("") { "%02x".format(it) }

    @Test
    fun zero20MatchesGoAndTypeScriptGoldenVector() {
        val zero20 = ByteArray(20)
        val encoded = SovraBech32.encode("sovra", zero20)
        assertEquals("sovra1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqgamf5", encoded)
        val (hrp, decoded) = SovraBech32.decode(encoded, "sovra")
        assertEquals("sovra", hrp)
        assertArrayEquals(zero20, decoded)
    }

    @Test
    fun secp256k1GeneratorHash160MatchesGoldenVector() {
        val secpG = hexToBytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        val hash160 = SovraBech32.sha256Ripemd160(secpG)
        assertEquals("751e76e8199196d454941c45d1b3a323f1433bd6", bytesToHex(hash160))
        val addr = SovraBech32.encode("sovra", hash160)
        val (_, rt) = SovraBech32.decode(addr, "sovra")
        assertArrayEquals(hash160, rt)
    }

    @Test
    fun didDerivationIsDeterministicAndTamperedChecksumFails() {
        val a1 = SovraBech32.deriveCosmosAddressFromDid("did:sovra:golden_vector_1")
        val a2 = SovraBech32.deriveCosmosAddressFromDid("did:sovra:golden_vector_1")
        assertEquals(a1, a2)
        // Strict cross-runtime parity with TS scripts/core/monetary-policy.ts deriveCosmosAddressFromDid()
        assertEquals("sovra17gjqagnuj05pffcpczpn3erajjkt39yzum9pzg", a1)
        val bad = a1.dropLast(1) + if (a1.endsWith("q")) "p" else "q"
        assertThrows(IllegalArgumentException::class.java) {
            SovraBech32.decode(bad, "sovra")
        }
    }
}
