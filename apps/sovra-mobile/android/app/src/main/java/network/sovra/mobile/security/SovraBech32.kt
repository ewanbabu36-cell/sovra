package network.sovra.mobile.security

import java.security.MessageDigest

/**
 * Canonical BIP-0173 Cosmos SDK Bech32 codec & address derivation for Sovra (`sovra1...`).
 * Matches Go `experimental/sovra-cosmos/app/encoding.go` and TypeScript
 * `scripts/core/monetary-policy.ts` byte-for-byte.
 *
 * NOTE: Sovereign Identity IDs (`SOVRA-ID-v1`) use BIP-350 Bech32m (const 0x2bc830a3, 33 bytes);
 * Cosmos L1 account addresses use BIP-0173 Bech32 (const 1, 20 bytes).
 */
object SovraBech32 {
    private const val CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
    private val GEN = intArrayOf(0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3)
    const val BECH32_CONST = 1
    const val COSMOS_ACC_HRP = "sovra"
    const val SOVRA_COSMOS_DID_DOMAIN_TAG = "SOVRA-COSMOS-ADDR-v1"

    private fun polymod(values: IntArray): Int {
        var chk = 1
        for (v in values) {
            val top = chk ushr 25
            chk = ((chk and 0x1ffffff) shl 5) xor v
            for (i in 0 until 5) {
                if (((top ushr i) and 1) != 0) chk = chk xor GEN[i]
            }
        }
        return chk
    }

    private fun hrpExpand(hrp: String): IntArray {
        val out = IntArray(hrp.length * 2 + 1)
        for (i in hrp.indices) out[i] = hrp[i].code ushr 5
        out[hrp.length] = 0
        for (i in hrp.indices) out[hrp.length + 1 + i] = hrp[i].code and 31
        return out
    }

    private fun convertBits(data: ByteArray, fromBits: Int, toBits: Int, pad: Boolean): IntArray {
        var acc = 0
        var bits = 0
        val maxv = (1 shl toBits) - 1
        val maxAcc = (1 shl (fromBits + toBits - 1)) - 1
        val out = ArrayList<Int>((data.size * fromBits + toBits - 1) / toBits)
        for (b in data) {
            val value = b.toInt() and 0xff
            require((value ushr fromBits) == 0) { "Invalid bit-group value" }
            acc = ((acc shl fromBits) or value) and maxAcc
            bits += fromBits
            while (bits >= toBits) {
                bits -= toBits
                out.add((acc ushr bits) and maxv)
            }
        }
        if (pad) {
            if (bits > 0) out.add((acc shl (toBits - bits)) and maxv)
        } else {
            require(bits < fromBits && ((acc shl (toBits - bits)) and maxv) == 0) { "Invalid Bech32 padding" }
        }
        return out.toIntArray()
    }

    fun encode(hrp: String, data: ByteArray): String {
        val lower = hrp.lowercase()
        require(lower.isNotEmpty()) { "HRP cannot be empty" }
        val words = convertBits(data, 8, 5, true)
        val expanded = hrpExpand(lower)
        val chkInput = IntArray(expanded.size + words.size + 6)
        System.arraycopy(expanded, 0, chkInput, 0, expanded.size)
        System.arraycopy(words, 0, chkInput, expanded.size, words.size)
        val mod = polymod(chkInput) xor BECH32_CONST
        val sb = StringBuilder(lower.length + 1 + words.size + 6)
        sb.append(lower).append('1')
        for (w in words) sb.append(CHARSET[w])
        for (i in 0 until 6) sb.append(CHARSET[(mod ushr (5 * (5 - i))) and 31])
        return sb.toString()
    }

    fun decode(bech: String, expectedHrp: String? = null): Pair<String, ByteArray> {
        require(bech.length in 8..90) { "Invalid Bech32 length" }
        require(bech == bech.lowercase() || bech == bech.uppercase()) { "Mixed-case Bech32 rejected" }
        val lower = bech.lowercase()
        val sep = lower.lastIndexOf('1')
        require(sep >= 1 && sep + 7 <= lower.length) { "Invalid separator position" }
        val hrp = lower.substring(0, sep)
        if (expectedHrp != null) require(hrp == expectedHrp.lowercase()) { "HRP mismatch" }
        val dataPart = lower.substring(sep + 1)
        val words = IntArray(dataPart.length)
        for (i in dataPart.indices) {
            val idx = CHARSET.indexOf(dataPart[i])
            require(idx >= 0) { "Invalid Bech32 char: ${dataPart[i]}" }
            words[i] = idx
        }
        val expanded = hrpExpand(hrp)
        val chkInput = IntArray(expanded.size + words.size)
        System.arraycopy(expanded, 0, chkInput, 0, expanded.size)
        System.arraycopy(words, 0, chkInput, expanded.size, words.size)
        require(polymod(chkInput) == BECH32_CONST) { "Invalid BIP-0173 checksum" }
        val payloadWords = ByteArray(words.size - 6) { words[it].toByte() }
        val decodedInts = convertBits(payloadWords, 5, 8, false)
        return hrp to ByteArray(decodedInts.size) { decodedInts[it].toByte() }
    }

    /**
     * Domain-tagged DID -> 20-byte Cosmos `sovra1...` address:
     * SHA-256("SOVRA-COSMOS-ADDR-v1" || did)[0..20] encoded in BIP-0173 Bech32.
     */
    fun deriveCosmosAddressFromDid(did: String, hrp: String = COSMOS_ACC_HRP): String {
        val clean = did.trim()
        require(clean.isNotEmpty()) { "DID cannot be empty" }
        val md = MessageDigest.getInstance("SHA-256")
        md.update(SOVRA_COSMOS_DID_DOMAIN_TAG.toByteArray(Charsets.UTF_8))
        md.update(clean.toByteArray(Charsets.UTF_8))
        return encode(hrp, md.digest().copyOfRange(0, 20))
    }

    /**
     * Pure-Kotlin RIPEMD-160(SHA-256(pubKey33)) -> 20-byte Cosmos account hash160
     * for cross-runtime parity with Go secp256k1.PubKey.Address() and TS monetary-policy.ts.
     */
    fun sha256Ripemd160(compressedPubKey33: ByteArray): ByteArray {
        require(compressedPubKey33.size == 33 && (compressedPubKey33[0].toInt() == 0x02 || compressedPubKey33[0].toInt() == 0x03)) {
            "Expected 33-byte compressed secp256k1 pubkey"
        }
        val sha = MessageDigest.getInstance("SHA-256").digest(compressedPubKey33)
        return ripemd160(sha)
    }

    private fun rotl(x: Int, n: Int): Int = (x shl n) or (x ushr (32 - n))

    private fun ripemd160(input: ByteArray): ByteArray {
        val r1 = intArrayOf(0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15, 7,4,13,1,10,6,15,3,12,0,9,5,2,14,11,8, 3,10,14,4,9,15,8,1,2,7,0,6,13,11,5,12, 1,9,11,10,0,8,12,4,13,3,7,15,14,5,6,2, 4,0,5,9,7,12,2,10,14,1,3,8,11,6,15,13)
        val r2 = intArrayOf(5,14,7,0,9,2,11,4,13,6,15,8,1,10,3,12, 6,11,3,7,0,13,5,10,14,15,8,12,4,9,1,2, 15,5,1,3,7,14,6,9,11,8,12,2,10,0,4,13, 8,6,4,1,3,11,15,0,5,12,2,13,9,7,10,14, 12,15,10,4,1,5,8,7,6,2,13,14,0,3,9,11)
        val s1 = intArrayOf(11,14,15,12,5,8,7,9,11,13,14,15,6,7,9,8, 7,6,8,13,11,9,7,15,7,12,15,9,11,7,13,12, 11,13,6,7,14,9,13,15,14,8,13,6,5,12,7,5, 11,12,14,15,14,15,9,8,9,14,5,6,8,6,5,12, 9,15,5,11,6,8,13,12,5,12,13,14,11,8,5,6)
        val s2 = intArrayOf(8,9,9,11,13,15,15,5,7,7,8,11,14,14,12,6, 9,13,15,7,12,8,9,11,7,7,12,7,6,15,13,11, 9,7,15,11,8,6,6,14,12,13,5,14,13,13,7,5, 15,5,8,11,14,14,6,14,6,9,12,9,12,5,15,8, 8,5,12,9,12,5,14,6,8,13,6,5,15,13,11,11)

        val bitLen = input.size.toLong() * 8L
        val padLen = ((56 - (input.size + 1) % 64) + 64) % 64
        val msg = ByteArray(input.size + 1 + padLen + 8)
        System.arraycopy(input, 0, msg, 0, input.size)
        msg[input.size] = 0x80.toByte()
        for (i in 0 until 8) msg[msg.size - 8 + i] = ((bitLen ushr (i * 8)) and 0xffL).toByte()

        var h0 = 0x67452301; var h1 = -0x10325477; var h2 = -0x67452302; var h3 = 0x10325476; var h4 = -0x3c2d1e10
        val x = IntArray(16)
        var off = 0
        while (off < msg.size) {
            for (i in 0 until 16) {
                val p = off + i * 4
                x[i] = (msg[p].toInt() and 0xff) or ((msg[p+1].toInt() and 0xff) shl 8) or ((msg[p+2].toInt() and 0xff) shl 16) or ((msg[p+3].toInt() and 0xff) shl 24)
            }
            var al = h0; var bl = h1; var cl = h2; var dl = h3; var el = h4
            var ar = h0; var br = h1; var cr = h2; var dr = h3; var er = h4
            for (j in 0 until 80) {
                val rnd = j / 16
                val fl = when (rnd) { 0 -> bl xor cl xor dl; 1 -> (bl and cl) or (bl.inv() and dl); 2 -> (bl or cl.inv()) xor dl; 3 -> (bl and dl) or (cl and dl.inv()); else -> bl xor (cl or dl.inv()) }
                val kl = when (rnd) { 0 -> 0; 1 -> 0x5a827999; 2 -> 0x6ed9eba1; 3 -> -0x70e44324; else -> -0x56ac02b2 }
                val tl = rotl(al + fl + x[r1[j]] + kl, s1[j]) + el
                al = el; el = dl; dl = rotl(cl, 10); cl = bl; bl = tl

                val fr = when (rnd) { 0 -> br xor (cr or dr.inv()); 1 -> (br and dr) or (cr and dr.inv()); 2 -> (br or cr.inv()) xor dr; 3 -> (br and cr) or (br.inv() and dr); else -> br xor cr xor dr }
                val kr = when (rnd) { 0 -> 0x50a28be6; 1 -> 0x5c4dd124; 2 -> 0x6d703ef3; 3 -> 0x7a6d76e9; else -> 0 }
                val tr = rotl(ar + fr + x[r2[j]] + kr, s2[j]) + er
                ar = er; er = dr; dr = rotl(cr, 10); cr = br; br = tr
            }
            val t = h1 + cl + dr
            h1 = h2 + dl + er; h2 = h3 + el + ar; h3 = h4 + al + br; h4 = h0 + bl + cr; h0 = t
            off += 64
        }
        val out = ByteArray(20)
        val hs = intArrayOf(h0, h1, h2, h3, h4)
        for (i in 0 until 5) for (b in 0 until 4) out[i * 4 + b] = ((hs[i] ushr (b * 8)) and 0xff).toByte()
        return out
    }
}
