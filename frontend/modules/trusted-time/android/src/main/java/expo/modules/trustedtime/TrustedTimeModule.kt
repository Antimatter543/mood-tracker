package expo.modules.trustedtime

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import java.io.InputStreamReader
import java.net.SocketTimeoutException
import java.net.URL
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.TrustManagerFactory

/**
 * GET a time server over HTTPS that trusts ONLY Mozilla's CA list and demands
 * Certificate Transparency (both bundled at build time,
 * plugins/withTrustedTimeData.js). Why: README.md next to this module.
 *
 * Resolves { ok: true, body } or { ok: false, reason }, never rejects:
 *   unavailable            the bundled lists are missing (a build without them)
 *   untrusted_certificate  TLS failed: not from a Mozilla-listed CA, wrong host, expired
 *   no_transparency        trusted CA, but fewer than 2 log operators vouch for it
 *   timeout | unreachable | server
 */
class TrustedTimeModule : Module() {
  private var sslContext: SSLContext? = null
  private var logs: Map<String, CtVerifier.Log>? = null

  override fun definition() = ModuleDefinition {
    Name("TrustedTime")

    AsyncFunction("get") { urls: List<String>, timeoutMs: Int ->
      get(urls, timeoutMs)
    }
  }

  /** Load the bundled roots and CT logs once; false when they are missing. */
  @Synchronized
  private fun load(): Boolean {
    if (sslContext != null && logs != null) return true
    val assets = appContext.reactContext?.assets ?: return false
    return try {
      val store = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null, null) }
      assets.open("trusted-time/roots.pem").use { input ->
        CertificateFactory.getInstance("X.509").generateCertificates(input).forEachIndexed { i, c ->
          store.setCertificateEntry("mozilla-$i", c)
        }
      }
      val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(store) }
      val ctx = SSLContext.getInstance("TLS").apply { init(null, tmf.trustManagers, null) }
      val l = assets.open("trusted-time/ct_logs.txt").use { CtVerifier.readLogs(InputStreamReader(it)) }
      if (store.size() == 0 || l.isEmpty()) return false
      sslContext = ctx
      logs = l
      true
    } catch (e: Exception) {
      false
    }
  }

  private fun get(urls: List<String>, timeoutMs: Int): Map<String, Any> {
    if (!load()) return mapOf("ok" to false, "reason" to "unavailable")
    var reason = "unreachable"
    for (url in urls) {
      if (!url.startsWith("https://")) continue
      val conn = URL(url).openConnection() as HttpsURLConnection
      try {
        conn.sslSocketFactory = sslContext!!.socketFactory
        conn.connectTimeout = timeoutMs
        conn.readTimeout = timeoutMs
        conn.useCaches = false
        conn.instanceFollowRedirects = false
        conn.connect()
        val chain = conn.serverCertificates.filterIsInstance<X509Certificate>()
        if (!vouchedFor(chain)) {
          reason = "no_transparency"
          continue
        }
        if (conn.responseCode !in 200..299) {
          reason = "server"
          continue
        }
        val body = conn.inputStream.use { it.readBytes() }
        if (body.size > 64 * 1024) {
          reason = "server"
          continue
        }
        return mapOf("ok" to true, "body" to String(body, Charsets.UTF_8))
      } catch (e: SocketTimeoutException) {
        reason = "timeout"
      } catch (e: SSLException) {
        reason = "untrusted_certificate"
      } catch (e: IOException) {
        reason = "unreachable"
      } catch (e: Exception) {
        reason = "unreachable"
      } finally {
        conn.disconnect()
      }
    }
    return mapOf("ok" to false, "reason" to reason)
  }

  /** The leaf is signed by the next certificate, and 2+ CT log operators vouch for it. */
  private fun vouchedFor(chain: List<X509Certificate>): Boolean {
    if (chain.size < 2) return false
    val leaf = chain[0]
    val issuer = chain[1]
    if (leaf.issuerX500Principal != issuer.subjectX500Principal) return false
    return try {
      leaf.verify(issuer.publicKey)
      CtVerifier.verifiedOperators(leaf, issuer, logs!!) >= MIN_OPERATORS
    } catch (e: Exception) {
      false
    }
  }

  companion object {
    /** Chrome's CT policy asks for SCTs from at least two distinct log operators. */
    const val MIN_OPERATORS = 2
  }
}
