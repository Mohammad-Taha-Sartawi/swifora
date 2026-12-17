import AudioToolbox
import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  /// The new-order sound (new_order.wav, also the sound of a new order's
  /// push), loaded once.
  private var newOrderSound: SystemSoundID = 0

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    registerSoundChannel(engineBridge.pluginRegistry)
  }

  /// While the app is open iOS shows no notification for a push, so a new
  /// order's sound is played from here when the app asks for it, as on
  /// Android (MainActivity.kt, the same channel name).
  private func registerSoundChannel(_ registry: FlutterPluginRegistry) {
    guard let registrar = registry.registrar(forPlugin: "SwiforaSound") else { return }
    let channel = FlutterMethodChannel(
      name: "swifora/sound",
      binaryMessenger: registrar.messenger()
    )
    channel.setMethodCallHandler { [weak self] call, result in
      if call.method == "playNewOrder" {
        result(self?.playNewOrderSound() ?? false)
      } else {
        result(FlutterMethodNotImplemented)
      }
    }
  }

  private func playNewOrderSound() -> Bool {
    if newOrderSound == 0 {
      guard let url = Bundle.main.url(forResource: "new_order", withExtension: "wav") else {
        return false
      }
      AudioServicesCreateSystemSoundID(url as CFURL, &newOrderSound)
    }
    guard newOrderSound != 0 else { return false }
    AudioServicesPlaySystemSound(newOrderSound)
    return true
  }
}
