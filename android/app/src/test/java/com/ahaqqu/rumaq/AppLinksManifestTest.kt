package com.ahaqqu.rumaq

import java.io.File
import java.net.URI
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

class AppLinksManifestTest {
    private val androidNs = "http://schemas.android.com/apk/res/android"

    private data class PathRule(
        val type: String,
        val value: String,
    )

    private data class ViewFilter(
        val autoVerify: Boolean,
        val categories: Set<String>,
        val schemes: Set<String>,
        val hosts: Set<String>,
        val pathRules: List<PathRule>,
    ) {
        fun matches(url: String): Boolean {
            val uri = URI.create(url)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            if (scheme !in schemes || host !in hosts) return false
            // Android IntentFilter matches all paths on the host when no path rules are declared.
            if (pathRules.isEmpty()) return true
            val path = uri.rawPath.orEmpty()
            return pathRules.any { rule ->
                when (rule.type) {
                    "path" -> path == rule.value
                    "pathPrefix" -> path.startsWith(rule.value)
                    else -> false
                }
            }
        }
    }

    private fun resolveMainFile(relativePath: String): File {
        val candidates = listOf(
            File("src/main/$relativePath"),
            File("app/src/main/$relativePath"),
        )
        return candidates.firstOrNull { it.isFile }
            ?: error("Unable to locate src/main/$relativePath from ${File(".").absolutePath}")
    }

    private fun parseXml(file: File): Element {
        val factory = DocumentBuilderFactory.newInstance().apply {
            isNamespaceAware = true
        }
        return factory.newDocumentBuilder().parse(file).documentElement
    }

    private fun Element.androidAttr(name: String): String? =
        getAttributeNS(androidNs, name).takeIf { it.isNotEmpty() }

    private fun Element.childElements(tagName: String): List<Element> {
        val result = mutableListOf<Element>()
        val children = childNodes
        for (i in 0 until children.length) {
            val node = children.item(i)
            if (node is Element && node.tagName == tagName) {
                result.add(node)
            }
        }
        return result
    }

    private fun loadViewFilters(manifest: Element): List<ViewFilter> {
        val application = manifest.childElements("application").single()
        val activities = application.childElements("activity")
        val filters = mutableListOf<ViewFilter>()
        for (activity in activities) {
            for (intentFilter in activity.childElements("intent-filter")) {
                val actions = intentFilter.childElements("action").mapNotNull { it.androidAttr("name") }
                if ("android.intent.action.VIEW" !in actions) continue
                val categories = intentFilter.childElements("category")
                    .mapNotNull { it.androidAttr("name") }
                    .toSet()
                val schemes = mutableSetOf<String>()
                val hosts = mutableSetOf<String>()
                val pathRules = mutableListOf<PathRule>()
                for (data in intentFilter.childElements("data")) {
                    data.androidAttr("scheme")?.let { schemes.add(it.lowercase()) }
                    data.androidAttr("host")?.let { hosts.add(it.lowercase()) }
                    data.androidAttr("path")?.let { pathRules.add(PathRule("path", it)) }
                    data.androidAttr("pathPrefix")?.let { pathRules.add(PathRule("pathPrefix", it)) }
                    data.androidAttr("pathPattern")?.let { pathRules.add(PathRule("pathPattern", it)) }
                    data.androidAttr("pathAdvancedPattern")?.let { pathRules.add(PathRule("pathAdvancedPattern", it)) }
                    data.androidAttr("pathSuffix")?.let { pathRules.add(PathRule("pathSuffix", it)) }
                }
                filters.add(
                    ViewFilter(
                        autoVerify = intentFilter.androidAttr("autoVerify") == "true",
                        categories = categories,
                        schemes = schemes,
                        hosts = hosts,
                        pathRules = pathRules,
                    ),
                )
            }
        }
        return filters
    }

    @Test
    fun appLinksMatchConsumerRoutesOnly() {
        val manifest = parseXml(resolveMainFile("AndroidManifest.xml"))
        val filters = loadViewFilters(manifest)

        assertEquals("Expected exactly one ACTION_VIEW intent-filter", 1, filters.size)
        val filter = filters.single()
        assertTrue("App Links filter must enable autoVerify", filter.autoVerify)
        assertTrue("Filter must include CATEGORY_DEFAULT", "android.intent.category.DEFAULT" in filter.categories)
        assertTrue("Filter must include CATEGORY_BROWSABLE", "android.intent.category.BROWSABLE" in filter.categories)
        assertEquals(setOf("https"), filter.schemes)
        assertEquals(setOf("rumaq.ahaqqu.com"), filter.hosts)

        // Guard against missing, catch-all, or malformed empty path rules.
        assertTrue(
            "Filter must declare explicit consumer path rules",
            filter.pathRules.isNotEmpty(),
        )
        assertFalse(
            "Filter must never use wildcard pathPrefix=\"/\"",
            filter.pathRules.any { it.type == "pathPrefix" && it.value == "/" },
        )
        assertFalse(
            "Filter must never use empty path or pathPrefix",
            filter.pathRules.any { it.value.isEmpty() },
        )
        assertTrue(
            "Filter must only use exact path or pathPrefix rules (no pattern/suffix catch-alls)",
            filter.pathRules.all { it.type == "path" || it.type == "pathPrefix" },
        )

        val positiveUrls = listOf(
            "https://rumaq.ahaqqu.com/",
            "https://rumaq.ahaqqu.com/promos",
            "https://rumaq.ahaqqu.com/promos/",
            "https://rumaq.ahaqqu.com/promos?category=susu",
            "https://rumaq.ahaqqu.com/campaigns",
            "https://rumaq.ahaqqu.com/campaigns/123e4567-e89b-12d3-a456-426614174000",
            "https://rumaq.ahaqqu.com/products",
            "https://rumaq.ahaqqu.com/products/123e4567-e89b-12d3-a456-426614174000",
            "https://rumaq.ahaqqu.com/shopping",
            "https://rumaq.ahaqqu.com/shopping/export",
            "https://rumaq.ahaqqu.com/watchlist",
            "https://rumaq.ahaqqu.com/watchlist/items",
            "https://rumaq.ahaqqu.com/profile",
            "https://rumaq.ahaqqu.com/profile/settings",
            "https://rumaq.ahaqqu.com/household",
            "https://rumaq.ahaqqu.com/household/invite",
            "https://rumaq.ahaqqu.com/privacy",
            "https://rumaq.ahaqqu.com/privacy/details",
            "https://rumaq.ahaqqu.com/credits",
            "https://rumaq.ahaqqu.com/credits/sources",
        )
        for (url in positiveUrls) {
            assertTrue("Expected consumer URL to match App Links: $url", filter.matches(url))
        }

        val negativeUrls = listOf(
            "https://rumaq.ahaqqu.com/admin",
            "https://rumaq.ahaqqu.com/admin/review",
            "https://rumaq.ahaqqu.com/api",
            "https://rumaq.ahaqqu.com/api/v1/offers",
            "https://rumaq.ahaqqu.com/account/signin",
            "https://rumaq.ahaqqu.com/account/callback",
            "https://rumaq.ahaqqu.com/internal/v1/runs",
            "https://rumaq.ahaqqu.com/.well-known/assetlinks.json",
            "https://rumaq.ahaqqu.com/healthz",
            "https://rumaq.ahaqqu.com/readyz",
            "https://rumaq.ahaqqu.com/promos-other",
            "https://rumaq.ahaqqu.com/campaigns-archive",
            "http://rumaq.ahaqqu.com/",
            "http://rumaq.ahaqqu.com/promos",
            "https://evil.example.com/",
            "https://evil.example.com/promos",
            "https://sub.rumaq.ahaqqu.com/promos",
        )
        for (url in negativeUrls) {
            assertFalse("Expected non-consumer or foreign URL NOT to match App Links: $url", filter.matches(url))
        }
    }

    @Test
    fun manifestEnforcesTwaSecurityAndUxInvariants() {
        val manifest = parseXml(resolveMainFile("AndroidManifest.xml"))

        // Only INTERNET permission is allowed.
        val permissions = manifest.childElements("uses-permission").mapNotNull { it.androidAttr("name") }
        assertEquals(listOf("android.permission.INTERNET"), permissions)

        // Android 11+ CustomTabsService package visibility query.
        val queryActions = manifest.childElements("queries")
            .flatMap { it.childElements("intent") }
            .flatMap { it.childElements("action") }
            .mapNotNull { it.androidAttr("name") }
        assertTrue(
            "Manifest must query CustomTabsService for Android 11+ TWA discovery",
            "android.support.customtabs.action.CustomTabsService" in queryActions,
        )

        val application = manifest.childElements("application").single()
        assertEquals(".RumaQApplication", application.androidAttr("name"))
        assertEquals("false", application.androidAttr("allowBackup"))

        val launcher = application.childElements("activity")
            .single { it.androidAttr("name") == ".LauncherActivity" }
        assertEquals("true", launcher.androidAttr("exported"))
        val launchMode = launcher.androidAttr("launchMode")
        assertTrue(
            "LauncherActivity must not force singleTask/singleInstance (conflicts with TWA trampoline handoff)",
            launchMode == null || (launchMode != "singleTask" && launchMode != "singleInstance"),
        )
        assertNull(
            "LauncherActivity must not lock screenOrientation (WCAG 1.3.4 / large-screen compliance)",
            launcher.androidAttr("screenOrientation"),
        )

        val launcherMeta = launcher.childElements("meta-data").associate { meta ->
            val key = requireNotNull(meta.androidAttr("name"))
            val value = meta.androidAttr("value") ?: meta.androidAttr("resource") ?: ""
            key to value
        }
        assertEquals("customtabs", launcherMeta["android.support.customtabs.trusted.FALLBACK_STRATEGY"])
        assertEquals("@string/launch_url", launcherMeta["android.support.customtabs.trusted.DEFAULT_URL"])
        assertEquals("@drawable/splash", launcherMeta["android.support.customtabs.trusted.SPLASH_IMAGE_DRAWABLE"])
        assertEquals("@color/backgroundColor", launcherMeta["android.support.customtabs.trusted.SPLASH_SCREEN_BACKGROUND_COLOR"])
        assertEquals("300", launcherMeta["android.support.customtabs.trusted.SPLASH_SCREEN_FADE_OUT_DURATION"])
        assertEquals("\${applicationId}.fileprovider", launcherMeta["android.support.customtabs.trusted.FILE_PROVIDER_AUTHORITY"])

        val delegationService = application.childElements("service")
            .firstOrNull { it.androidAttr("name") == "com.google.androidbrowserhelper.trusted.DelegationService" }
        assertNotNull("DelegationService must be declared", delegationService)
        assertEquals("true", delegationService?.androidAttr("exported"))

        val fileProvider = application.childElements("provider")
            .firstOrNull { it.androidAttr("name") == "androidx.core.content.FileProvider" }
        assertNotNull("FileProvider must be declared", fileProvider)
        assertEquals("false", fileProvider?.androidAttr("exported"))
        assertEquals("true", fileProvider?.androidAttr("grantUriPermissions"))
        assertEquals(
            launcherMeta["android.support.customtabs.trusted.FILE_PROVIDER_AUTHORITY"],
            fileProvider?.androidAttr("authorities"),
        )
    }

    @Test
    fun shortcutsUseCanonicalHttpsUrlsAndBilingualStrings() {
        val shortcutsXml = parseXml(resolveMainFile("res/xml/shortcuts.xml"))
        val shortcuts = shortcutsXml.childElements("shortcut")
        assertEquals(3, shortcuts.size)

        val urls = shortcuts.map { shortcut ->
            val intent = shortcut.childElements("intent").single()
            assertEquals("com.ahaqqu.rumaq", intent.androidAttr("targetPackage"))
            assertEquals("com.ahaqqu.rumaq.LauncherActivity", intent.androidAttr("targetClass"))
            val data = requireNotNull(intent.androidAttr("data"))
            assertFalse("Shortcut URL must not carry ?lang= query param: $data", "?lang=" in data)
            data
        }
        assertEquals(
            listOf(
                "https://rumaq.ahaqqu.com/promos",
                "https://rumaq.ahaqqu.com/campaigns",
                "https://rumaq.ahaqqu.com/shopping",
            ),
            urls,
        )

        val defaultStrings = parseXml(resolveMainFile("res/values/strings.xml"))
            .childElements("string")
            .associate { it.getAttribute("name") to it.textContent }
        val enStrings = parseXml(resolveMainFile("res/values-en/strings.xml"))
            .childElements("string")
            .associate { it.getAttribute("name") to it.textContent }

        val requiredShortcutKeys = listOf(
            "shortcut_promos_short",
            "shortcut_promos_long",
            "shortcut_campaigns_short",
            "shortcut_campaigns_long",
            "shortcut_shopping_short",
            "shortcut_shopping_long",
        )
        for (key in requiredShortcutKeys) {
            assertTrue("Missing default string key: $key", !defaultStrings[key].isNullOrBlank())
            assertTrue("Missing English string key: $key", !enStrings[key].isNullOrBlank())
        }
    }
}
