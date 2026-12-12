import java.io.FileInputStream
import java.util.Properties
import org.gradle.api.GradleException

plugins {
    id("com.android.application")
    id("com.google.firebase.crashlytics")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

val releaseSigningProperties =
    Properties()

val releaseSigningPropertiesFile =
    rootProject.file("key.properties")

if (releaseSigningPropertiesFile.isFile) {
    FileInputStream(
        releaseSigningPropertiesFile,
    ).use { input ->
        releaseSigningProperties.load(input)
    }
}

val requiredReleaseSigningProperties =
    listOf(
        "storePassword",
        "keyPassword",
        "keyAlias",
        "storeFile",
    )

val releaseSigningStorePath =
    releaseSigningProperties
        .getProperty("storeFile")
        ?.trim()
        ?.takeIf { it.isNotEmpty() }

val releaseSigningStoreFile =
    releaseSigningStorePath
        ?.let { path ->
            rootProject.file(path)
        }

fun requireReleaseSigning() {
    if (!releaseSigningPropertiesFile.isFile) {
        throw GradleException(
            "SWIFORA_ANDROID_RELEASE_SIGNING_REQUIRED: " +
                "android/key.properties is required " +
                "for Android release artifacts.",
        )
    }

    val missing =
        requiredReleaseSigningProperties
            .filter { propertyName ->
                releaseSigningProperties
                    .getProperty(propertyName)
                    ?.trim()
                    .isNullOrEmpty()
            }

    if (missing.isNotEmpty()) {
        throw GradleException(
            "SWIFORA_ANDROID_RELEASE_SIGNING_REQUIRED: " +
                "missing required signing properties: " +
                missing.joinToString(", "),
        )
    }

    if (releaseSigningStoreFile?.isFile != true) {
        throw GradleException(
            "SWIFORA_ANDROID_RELEASE_SIGNING_REQUIRED: " +
                "the configured release keystore " +
                "does not exist or is not a file.",
        )
    }
}

// The staging build (tool\build-release.ps1 -Staging, which passes
// -P swiforaStaging=true) installs next to the real app, under its own id
// and name, and talks to the staging server. Without the property nothing
// changes.
val swiforaStaging =
    project.findProperty("swiforaStaging")?.toString() == "true"

android {
    namespace = "com.swifora.app"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId =
            if (swiforaStaging) "com.swifora.app.staging" else "com.swifora.app"
        manifestPlaceholders["appLabel"] =
            if (swiforaStaging) "سويفورا تجريبي" else "Swifora"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        // 24: required by Sign in with Google (google_sign_in_android).
        minSdk = maxOf(flutter.minSdkVersion, 24)
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        create("release") {
            keyAlias =
                releaseSigningProperties
                    .getProperty("keyAlias")
                    ?.trim()

            keyPassword =
                releaseSigningProperties
                    .getProperty("keyPassword")

            storeFile =
                releaseSigningStoreFile

            storePassword =
                releaseSigningProperties
                    .getProperty("storePassword")
        }
    }

    buildTypes {
        release {
            signingConfig =
                signingConfigs.getByName("release")

            // Firebase is set up from Dart (dart-defines), with no
            // google-services.json, so there is no Google App ID for the
            // R8 mapping upload; it stays off. Dart stack traces are not
            // affected; only Java/Kotlin frames stay obfuscated.
            configure<com.google.firebase.crashlytics.buildtools.gradle.CrashlyticsExtension> {
                mappingFileUploadEnabled = false
            }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

val protectedReleaseSigningTasks =
    setOf(
        "validateSigningRelease",
        "signReleaseBundle",
        "packageRelease",
        "assembleRelease",
        "bundleRelease",
    )

tasks.configureEach {
    if (name in protectedReleaseSigningTasks) {
        doFirst {
            requireReleaseSigning()
        }
    }
}

flutter {
    source = "../.."
}
