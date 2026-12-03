import 'package:flutter/material.dart';

final ValueNotifier<ThemeMode> appThemeMode = ValueNotifier<ThemeMode>(ThemeMode.dark);

void toggleAppThemeMode(BuildContext context) {
  final isCurrentlyDark = Theme.of(context).brightness == Brightness.dark;
  appThemeMode.value = isCurrentlyDark ? ThemeMode.light : ThemeMode.dark;
}
