// ONYX for Android TV, built for the NVIDIA Shield (Pro): the ONYX UI (React, built
// by `npm run build:android` into src/main/assets/web) in WebViews, with Media3
// ExoPlayer for video (HDR10, Dolby Vision, Dolby/DTS passthrough, frame-rate matching).

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val appVersion = Regex("\"version\"\\s*:\\s*\"([^\"]+)\"").find(rootDir.resolve("../package.json").readText())!!.groupValues[1]
// versionCode from the version: 2.1.3 → 20103 (+ CI build number, if any, for sideload updates).
val code = appVersion.split(".").map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
    .let { (it.getOrElse(0) { 0 } * 10000 + it.getOrElse(1) { 0 } * 100 + it.getOrElse(2) { 0 }) * 100 }
val buildNo = (System.getenv("ONYX_BUILD_NUMBER") ?: "0").toInt() % 100

// Release signing: a keystore from the environment (CI secrets), else the debug key.
val ks = System.getenv("ONYX_KEYSTORE")?.let { file(it) }?.takeIf { it.exists() }

android {
    namespace = "tv.onyx.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "tv.onyx.app"
        // Android 7.1+: Fire OS 6 (older Fire TV Sticks) as well as the Shield.
        minSdk = 25
        targetSdk = 35
        versionCode = code + buildNo
        versionName = appVersion
    }

    signingConfigs {
        if (ks != null) {
            create("release") {
                storeFile = ks
                storePassword = System.getenv("ONYX_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ONYX_KEY_ALIAS") ?: "onyx"
                keyPassword = System.getenv("ONYX_KEY_PASSWORD") ?: System.getenv("ONYX_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = if (ks != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { buildConfig = true }
    // Media3's @UnstableApi is a lint opt-in; this app uses it on purpose.
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }

    // The web build must be there (npm run build:android).
    androidResources { noCompress += listOf("json") }
}

dependencies {
    val media3 = "1.5.1"
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-exoplayer-hls:$media3")
    implementation("androidx.media3:media3-ui:$media3")
    implementation("androidx.core:core:1.13.1")
}

tasks.register("checkWebBuild") {
    doLast {
        if (!file("src/main/assets/web/index.html").exists()) {
            throw GradleException("Run `npm run build:android` first (the ONYX UI goes into src/main/assets/web).")
        }
    }
}
tasks.named("preBuild") { dependsOn("checkWebBuild") }
