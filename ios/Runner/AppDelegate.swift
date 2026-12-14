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
    // MainActivity.kt). A system sound: no file to add to the bundle; with
    // the phone on silent it vibrates.
    let sound = FlutterMethodChannel(
      name: "swifora/sound",
      binaryMessenger: engineBridge.applicationRegistrar.messenger()
    )
    sound.setMethodCallHandler { call, result in
      if call.method == "playNewOrder" {
        AudioServicesPlayAlertSound(SystemSoundID(1007))
        result(true)
      } else {
        result(FlutterMethodNotImplemented)
      }
    }
  }
}
