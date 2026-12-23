import AudioToolbox
import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    // While the app is open iOS plays no sound for a push, so a new order's
    // sound is played from here when the app asks for it (as on Android,
    // MainActivity.kt): Swifora's own files in the bundle (the ones the
    // server names in a push), else a system sound.
    // With the phone on silent it vibrates.
    let sound = FlutterMethodChannel(
      name: "swifora/sound",
      binaryMessenger: engineBridge.applicationRegistrar.messenger()
    )
    sound.setMethodCallHandler { call, result in
      switch call.method {
      case "playNewOrder":
        AudioServicesPlayAlertSound(AppDelegate.sound("swifora_order"))
        result(true)
      case "playNotice":
        AudioServicesPlayAlertSound(AppDelegate.sound("swifora_notice"))
        result(true)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }

  private static var cachedSounds: [String: SystemSoundID] = [:]

  /// One of Swifora's sounds, loaded once; the system "tri-tone" if missing.
  static func sound(_ name: String) -> SystemSoundID {
    if let known = cachedSounds[name] { return known }
    var id = SystemSoundID(1007)
    if let url = Bundle.main.url(forResource: name, withExtension: "wav") {
      var made: SystemSoundID = 0
      if AudioServicesCreateSystemSoundID(url as CFURL, &made) == kAudioServicesNoError {
        id = made
      }
    }
    cachedSounds[name] = id
    return id
  }
}
