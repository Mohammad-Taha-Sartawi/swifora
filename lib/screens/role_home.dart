import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../bloc/provider/provider_bloc.dart';
import '../models/user_model.dart';
import 'home_screen.dart';
import 'provider_home_screen.dart';
import 'store_home_screen.dart';

/// The home of a signed-in account: the customer's, the driver's or the
/// store's. After signing in, and after a «حساب عرض» switch.
Widget roleHomeFor(UserModel user, String token) {
  if (user.role == 'store') {
    return StoreHomeScreen(user: user, token: token);
  }
  if (user.role == 'provider') {
    return BlocProvider(
      create: (_) => ProviderBloc(),
      child: ProviderHomeScreen(user: user, token: token),
    );
  }
  return HomeScreen(user: user, role: user.role, token: token);
}
