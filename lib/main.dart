import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'bloc/auth/auth_bloc.dart';
import 'bloc/auth/auth_event.dart';
import 'bloc/auth/auth_state.dart';
import 'bloc/app/app_bloc.dart';
import 'bloc/app/app_state.dart';
import 'bloc/notification/notification_bloc.dart';
import 'services/crash_reporting.dart';
import 'services/theme_service.dart';
import 'services/theme_preferences.dart';
import 'services/locale_preferences.dart';
import 'package:swifora/services/api_config.dart';
import 'services/location_service.dart';
import 'services/legal_consent_service.dart';
import 'services/maintenance_service.dart';
import 'services/push_notification_service.dart';
import 'screens/login_screen.dart';
import 'widgets/ui/app_update_gate.dart';
import 'widgets/ui/legal_consent_gate.dart';
import 'widgets/ui/maintenance_gate.dart';
import 'widgets/ui/feature_on.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Uncaught errors go to Crashlytics in release builds on Android and iOS;
  // Firebase starts in the background so the first frame does not wait.
  CrashReporting.installErrorHandlers();
  // Before anything else: when the system starts the app for a push in the
  // background (a location request), the handler must be there at once.
  if (!kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.android ||
          defaultTargetPlatform == TargetPlatform.iOS)) {
    FirebaseMessaging.onBackgroundMessage(firebaseBackgroundHandler);
  }
  unawaited(CrashReporting.initialize());
  // The invoice PDF's Arabic font is under the SIL Open Font License,
  // which must travel with it.
  LicenseRegistry.addLicense(() async* {
    yield LicenseEntryWithLineBreaks(const [
      'Noto Naskh Arabic',
    ], await rootBundle.loadString('assets/fonts/NotoNaskhArabic-OFL.txt'));
  });
  // The app's own font (Almarai) is under the same license.
  LicenseRegistry.addLicense(() async* {
    yield LicenseEntryWithLineBreaks(const [
      'Almarai',
    ], await rootBundle.loadString('assets/fonts/Almarai-OFL.txt'));
  });
  await ApiConfig.init();
  // Before the app's navigator: Android's back button does nothing while
  // the maintenance screen shows.
  MaintenanceService.instance.installBackGuard();
  LegalConsentService.instance.installBackGuard();
  // Location permission, the GPS fix (up to 10 s) and the nearest-area
  // lookup run in the background instead of delaying the first frame. The
  // detected area is advisory: the server uses the account's saved area.
  unawaited(LocationService.initialize());
  final initialTheme = await ThemePreferences.load();
  final initialLocale = await LocalePreferences.load();
  runApp(SwiforaApp(initialTheme: initialTheme, initialLocale: initialLocale));
}

class SwiforaApp extends StatelessWidget {
  final AuthBloc Function()? authBlocFactory;
  final ThemeMode initialTheme;
  final Locale initialLocale;

  const SwiforaApp({
    super.key,
    this.authBlocFactory,
    this.initialTheme = ThemeMode.light,
    this.initialLocale = const Locale('ar'),
  });

  @override
  Widget build(BuildContext context) {
    return MultiBlocProvider(
      providers: [
        BlocProvider<AuthBloc>(
          create: (_) => authBlocFactory?.call() ?? AuthBloc(),
        ),
        BlocProvider(
          create: (_) =>
              AppBloc(initialTheme: initialTheme, initialLocale: initialLocale),
        ),
        BlocProvider(create: (_) => NotificationBloc()),
      ],
      child: BlocBuilder<AppBloc, AppState>(
        builder: (context, appState) {
          return MaterialApp(
            title: 'Swifora',
            debugShowCheckedModeBanner: false,
            theme: AppTheme.light,
            darkTheme: AppTheme.dark,
            themeMode: appState.themeMode,
            locale: appState.locale,
            supportedLocales: const [Locale('ar'), Locale('en')],
            localizationsDelegates: const [
              GlobalMaterialLocalizations.delegate,
              GlobalWidgetsLocalizations.delegate,
              GlobalCupertinoLocalizations.delegate,
            ],
            home: const LoginScreen(),
            // A newer version in Google Play is offered above every screen;
            // an optional one waits while the saved session is checked.
            // Maintenance mode covers everything, the update included; when
            // it ends, a saved session it kept from being restored is
            // restored.
            builder: (context, child) => MaintenanceGate(
              onEnded: () {
                final auth = context.read<AuthBloc>();
                final state = auth.state;
                if (state is AuthError || state is AuthOffline) {
                  auth.add(CheckAuthEvent());
                }
              },
              child: FeatureWatcher(
                child: BlocSelector<AuthBloc, AuthState, String?>(
                  selector: (auth) => auth is AuthSuccess ? auth.token : null,
                  builder: (context, token) => LegalConsentGate(
                    token: token,
                    child: BlocBuilder<AuthBloc, AuthState>(
                      buildWhen: (previous, current) =>
                          (previous is AuthRestoring) !=
                          (current is AuthRestoring),
                      builder: (context, auth) => AppUpdateGate(
                        holdOptional: auth is AuthRestoring,
                        child: child ?? const SizedBox.shrink(),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
