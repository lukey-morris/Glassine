plugins {
    id("com.android.application")
    kotlin("plugin.serialization")
    kotlin("plugin.compose")
}

android {
    namespace = "com.lukeymorris.glassine"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    defaultConfig {
        applicationId = "com.lukeymorris.glassine"
        minSdk = 28
        targetSdk = 36
        versionCode = 12
        versionName = "1.4.1"
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") } // for the map
    }
    packaging.jniLibs.useLegacyPackaging = true // squeezed, or the map would make the download three times as big
    // Test builds install beside a released app, and over an earlier test build if they're signed with the same key.
    val testKey = System.getenv("GLASSINE_TEST_KEYSTORE")
    if (testKey != null) signingConfigs.getByName("debug").storeFile = file(testKey)
    // The released app is signed with a key that's never in the repository.
    val uploadKey = System.getenv("GLASSINE_UPLOAD_KEYSTORE")
    if (uploadKey != null) signingConfigs.create("upload") {
        storeFile = file(uploadKey)
        storePassword = System.getenv("GLASSINE_UPLOAD_PASSWORD")
        keyAlias = "upload"
        keyPassword = System.getenv("GLASSINE_UPLOAD_PASSWORD")
    }
    buildTypes {
        debug {
            applicationIdSuffix = ".test"
            versionNameSuffix = "-test"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.findByName("upload")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
        // The released app in every way but its name and key, for trying on a phone.
        create("trial") {
            initWith(getByName("release"))
            applicationIdSuffix = ".test"
            versionNameSuffix = "-test"
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true }
    testOptions.unitTests.isIncludeAndroidResources = true
    testOptions.unitTests.all { it.testLogging.exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}

dependencies {
    implementation(project(":core"))
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    // The pairing code and film boxes. Read on the phone, without Google's services.
    implementation("androidx.camera:camera-camera2:1.7.0")
    implementation("androidx.camera:camera-lifecycle:1.7.0")
    implementation("androidx.camera:camera-view:1.7.0")
    implementation("com.google.zxing:core:3.6.0")
    // Drawing on contact sheets: where the pen will be next, and frames that TalkBack can find.
    implementation("androidx.input:input-motionprediction:1.0.0")
    implementation("androidx.customview:customview:1.2.0")
    // The map for moving a shot. Its tiles come from OpenFreeMap, not Google.
    implementation("org.maplibre.gl:android-sdk:13.8.1")

    testImplementation(kotlin("test-junit"))
    testImplementation("org.robolectric:robolectric:4.18.1")
    testImplementation(platform("androidx.compose:compose-bom:2026.12.00"))
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
