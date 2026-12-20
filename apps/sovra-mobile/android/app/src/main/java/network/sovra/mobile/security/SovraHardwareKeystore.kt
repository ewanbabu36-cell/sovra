package network.sovra.mobile.security

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import androidx.biometric.BiometricManager
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec

/**
 * SovraHardwareKeystore: Hardware-Backed Android Keystore / StrongBox Vault Key Wrapper.
 * Supports both hardware-backed keys and user-authenticated biometric-gated keys
 * (`.setUserAuthenticationRequired(true)`) unlocked only via BiometricPrompt.CryptoObject.
 */
class SovraHardwareKeystore {
    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "sovra_identity_vault_master_v1"
        private const val BIOMETRIC_KEY_ALIAS = "sovra_identity_vault_biometric_v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_TAG_BITS = 128
    }

    private fun buildKeySpec(alias: String, requireUserAuth: Boolean, tryStrongBox: Boolean): KeyGenParameterSpec {
        val builder = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)

        if (requireUserAuth) {
            builder.setUserAuthenticationRequired(true)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                builder.setUserAuthenticationParameters(
                    0,
                    KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL
                )
            } else {
                @Suppress("DEPRECATION")
                builder.setUserAuthenticationValidityDurationSeconds(-1)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                builder.setInvalidatedByBiometricEnrollment(true)
            }
        }
        if (tryStrongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            builder.setIsStrongBoxBacked(true)
        }
        return builder.build()
    }

    private fun getOrCreateKey(alias: String, requireUserAuth: Boolean): SecretKey {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = ks.getEntry(alias, null) as? KeyStore.SecretKeyEntry
        if (existing != null) {
            return existing.secretKey
        }
        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        return try {
            keyGenerator.init(buildKeySpec(alias, requireUserAuth, tryStrongBox = true))
            keyGenerator.generateKey()
        } catch (_: StrongBoxUnavailableException) {
            keyGenerator.init(buildKeySpec(alias, requireUserAuth, tryStrongBox = false))
            keyGenerator.generateKey()
        }
    }

    private fun getOrCreateMasterKey(): SecretKey = getOrCreateKey(KEY_ALIAS, requireUserAuth = false)

    private fun getOrCreateBiometricKey(): SecretKey = getOrCreateKey(BIOMETRIC_KEY_ALIAS, requireUserAuth = true)

    fun canAuthenticateBiometric(context: Context): Boolean {
        val manager = BiometricManager.from(context)
        val authenticators = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        } else {
            BiometricManager.Authenticators.BIOMETRIC_STRONG
        }
        return manager.canAuthenticate(authenticators) == BiometricManager.BIOMETRIC_SUCCESS
    }

    fun getBiometricEncryptCipher(): Cipher {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateBiometricKey())
        return cipher
    }

    fun getBiometricDecryptCipher(wrappedJson: String): Cipher {
        val obj = JSONObject(wrappedJson)
        val iv = Base64.decode(obj.getString("ivB64"), Base64.DEFAULT)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateBiometricKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
        return cipher
    }

    fun wrapSecretWithAuthenticatedCipher(secretBase64: String, authenticatedCipher: Cipher): String {
        val plaintext = Base64.decode(secretBase64, Base64.DEFAULT)
        val ct = authenticatedCipher.doFinal(plaintext)
        val iv = authenticatedCipher.iv
        return JSONObject().apply {
            put("hwBacked", true)
            put("biometricGated", true)
            put("ivB64", Base64.encodeToString(iv, Base64.NO_WRAP))
            put("ctB64", Base64.encodeToString(ct, Base64.NO_WRAP))
        }.toString()
    }

    fun unwrapSecretWithAuthenticatedCipher(wrappedJson: String, authenticatedCipher: Cipher): String {
        val obj = JSONObject(wrappedJson)
        val ct = Base64.decode(obj.getString("ctB64"), Base64.DEFAULT)
        val plaintext = authenticatedCipher.doFinal(ct)
        return Base64.encodeToString(plaintext, Base64.NO_WRAP)
    }

    fun isStrongBoxOrTee(): Boolean {
        return try {
            val key = getOrCreateMasterKey()
            val factory = SecretKeyFactory.getInstance(key.algorithm, ANDROID_KEYSTORE)
            val keyInfo = factory.getKeySpec(key, KeyInfo::class.java) as KeyInfo
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                keyInfo.securityLevel == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT ||
                    keyInfo.securityLevel == KeyProperties.SECURITY_LEVEL_STRONGBOX
            } else {
                @Suppress("DEPRECATION")
                keyInfo.isInsideSecureHardware
            }
        } catch (_: Exception) {
            false
        }
    }

    fun isHardwareBacked(): Boolean {
        return isStrongBoxOrTee()
    }

    fun wrapSecret(secretBase64: String): String {
        val plaintext = Base64.decode(secretBase64, Base64.DEFAULT)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        val teeBacked = isStrongBoxOrTee()
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateMasterKey())
        val ct = cipher.doFinal(plaintext)
        val iv = cipher.iv
        return JSONObject().apply {
            put("hwBacked", teeBacked)
            put("ivB64", Base64.encodeToString(iv, Base64.NO_WRAP))
            put("ctB64", Base64.encodeToString(ct, Base64.NO_WRAP))
        }.toString()
    }

    fun unwrapSecret(wrappedJson: String): String {
        val obj = JSONObject(wrappedJson)
        val iv = Base64.decode(obj.getString("ivB64"), Base64.DEFAULT)
        val ct = Base64.decode(obj.getString("ctB64"), Base64.DEFAULT)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateMasterKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
        val plaintext = cipher.doFinal(ct)
        return Base64.encodeToString(plaintext, Base64.NO_WRAP)
    }
}
