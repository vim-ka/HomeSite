import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The signing key lives outside the repository (README, «Сборка»); without it only the debug build is signed.
val signing = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

base { archivesName = "HomeSite-SMS" }

android {
    namespace = "ru.homesite.smsphone"
    compileSdk = 35

    defaultConfig {
        applicationId = "ru.homesite.smsphone"
        minSdk = 23          // Huawei Y5 2017 (MYA-U29): Android 6.0
        targetSdk = 28       // installed by hand, not from Play; newer targets only restrict background work
        versionCode = 3
        versionName = "1.2"
    }

    signingConfigs {
        if (signing.isNotEmpty()) create("release") {
            storeFile = file(signing.getProperty("storeFile"))
            storePassword = signing.getProperty("storePassword")
            keyAlias = signing.getProperty("keyAlias")
            keyPassword = signing.getProperty("keyPassword")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    lint { disable += listOf("ExpiredTargetSdkVersion", "OldTargetApi", "SetTextI18n", "HardcodedText", "UnnecessaryRequiredFeature") }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")   // android.jar has only stubs of org.json
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    testImplementation("com.squareup.okhttp3:okhttp-tls:4.12.0")
}
