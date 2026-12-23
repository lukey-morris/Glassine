package com.morrisindustries.glassine.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.net.URI
import java.security.MessageDigest
import java.time.Instant
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

// Optional cloud sync: the phone and the computer leave each other encrypted messages on the user's own
// website. The other half is server/src/sync/relay.js.

/** Where the messages are left. It comes from the computer over Wi-Fi, and is gone when cloud sync is turned off there. */
@Serializable
data class Relay(val url: String, val key: String) {
    val host: String get() = runCatching { URI(url).host }.getOrNull() ?: url
}

/** Everything the computer hasn't answered yet, as one message. */
data class Letter(val changes: List<Change>, val photos: List<Item>) {
    data class Item(val clientId: String, val file: String)
    val isEmpty get() = changes.isEmpty() && photos.isEmpty()

    /** A new id each time it's left, so the computer answers it even if nothing else changed. */
    fun encoded(id: String = Ids.make()): String = JsonObject(
        mapOf(
            "id" to JsonPrimitive(id),
            "ops" to JsonArray(changes.map { JsonObject(it.message) }),
            "photos" to JsonArray(photos.map { JsonObject(mapOf("client_id" to JsonPrimitive(it.clientId), "file" to JsonPrimitive(it.file))) }),
        ),
    ).toString()
}

/** What the computer leaves in return. */
@Serializable
data class Answer(
    val at: Double,
    /** Cloud sync was turned off on the computer. */
    val off: Boolean? = null,
    val results: List<PushResult>? = null,
    val photos: List<PhotoResult>? = null,
    val state: Library? = null,
) {
    @Serializable
    data class PhotoResult(val file: String, val ok: Boolean, val error: String? = null)
}

/** The next message. */
fun Notebook.letter(limit: Int = 500, photos: Int = 40): Letter {
    val out = outgoing(limit)
    val sent = out.map { it.id }.toSet()
    // A photo can't arrive before its frame.
    val later = waiting.filter { it.kind == Change.Kind.FRAME && it.id !in sent }.mapNotNull { it.fields.text("client_id") }.toSet()
    return Letter(out, waitingPhotos.filter { it !in later }.take(photos).mapNotNull { id -> this.photos[id]?.let { Letter.Item(id, it.file) } })
}

/** Takes in the computer's answer. Returns the photo files that are no longer needed. */
fun Notebook.read(a: Answer): List<String> {
    if (a.off == true) { forgetRelay(); return emptyList() }
    received(a.results ?: emptyList())
    for (p in a.photos ?: emptyList()) {
        val id = photos.entries.firstOrNull { it.value.file == p.file && !it.value.uploaded }?.key ?: continue
        if (p.ok) uploaded(id, p.file) else refusedPhoto(id, p.error ?: "Your computer couldn't save this photo")
    }
    // It may have been left before the last sync over Wi-Fi.
    val lib = a.state ?: return emptyList()
    if (a.at <= (synced.at ?: 0.0) || !canTake(lib)) return emptyList()
    return refresh(lib.copy(at = a.at), Instant.ofEpochMilli(a.at.toLong()))
}

/** The box's name and key, worked out from the pairing token the same way as in server/src/sync/box.js. */
class CloudBox(token: String) {
    val id: String
    private val key: SecretKeySpec

    init {
        val hash = sha256(token.toByteArray())
        id = hex(sha256("glassine-box:${hex(hash)}".toByteArray())).take(32)
        // HKDF-SHA256 with an empty salt and 32 bytes out, which is one round of it.
        val prk = hmac(ByteArray(32), hash)
        key = SecretKeySpec(hmac(prk, "glassine-relay-v1".toByteArray() + 1), "AES")
    }

    /** Nonce, ciphertext and tag. The file's name is authenticated too, so files can't be swapped. */
    fun seal(data: ByteArray, name: String): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key) // makes its own random nonce
        c.updateAAD(name.toByteArray())
        return c.iv + c.doFinal(data)
    }
    fun open(sealed: ByteArray, name: String): ByteArray {
        require(sealed.size >= 28) { "Too short" }
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed, 0, 12))
        c.updateAAD(name.toByteArray())
        return c.doFinal(sealed, 12, sealed.size - 12)
    }

    private fun hmac(key: ByteArray, data: ByteArray) = Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); doFinal(data) }
}

private fun sha256(data: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(data)
private fun hex(data: ByteArray) = data.joinToString("") { "%02x".format(it) }
/** A certificate's fingerprint, as it is in the pairing code. */
fun fingerprint(certificate: ByteArray) = hex(sha256(certificate))
