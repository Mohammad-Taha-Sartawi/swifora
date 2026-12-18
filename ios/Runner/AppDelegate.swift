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
    // MainActivity.kt): Swifora's own new_order.wav in the bundle (the same
    // file the server names in a new order's push), else a system sound.
    // With the phone on silent it vibrates.
    let sound = FlutterMethodChannel(
      name: "swifora/sound",
      binaryMessenger: engineBridge.applicationRegistrar.messenger()
    )
    sound.setMethodCallHandler { call, result in
      if call.method == "playNewOrder" {
        AudioServicesPlayAlertSound(AppDelegate.newOrderSound())
        result(true)
      } else {
        result(FlutterMethodNotImplemented)
      }
    }
  }

  private static var cachedNewOrderSound: SystemSoundID?

  /// Swifora's new-order sound, loaded once; the system "tri-tone" if missing.
  static func newOrderSound() -> SystemSoundID {
    if let known = cachedNewOrderSound { return known }
    var id = SystemSoundID(1007)
    if let url = Bundle.main.url(forResource: "new_order", withExtension: "wav") {
      var made: SystemSoundID = 0
      if AudioServicesCreateSystemSoundID(url as CFURL, &made) == kAudioServicesNoError {
        id = made
      }
    }
    cachedNewOrderSound = id
    return id
  }
}
