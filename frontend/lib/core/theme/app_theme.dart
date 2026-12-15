import 'package:flutter/material.dart';

import 'app_fonts.dart';

/// Bleiben × Stitch "Lumière" palette (docs/stitch): emerald primary, amber accent,
/// pearl / blue-grey canvas, slate ink, glass-white surfaces.
/// Existing names are kept so every screen picks up the new look; values match the
/// web app's CSS tokens (frontend-next/src/app/globals.css).
class AppTheme {
  /// Primary — buttons, logo mark, offer bar (`--forest`, Stitch bleiben-emerald).
  static const Color forest = Color(0xFF0E4C43);

  /// Pressed / hovered primary.
  static const Color forestHover = Color(0xFF0B3F38);

  /// Secondary green for accents and charts.
  static const Color moss = Color(0xFF4F8A74);

  /// Page background (`--paper`, Stitch light-surface).
  static const Color cream = Color(0xFFF7F8FC);
  static const Color paper = cream;

  /// Pearl — text on dark / photographic surfaces.
  static const Color pearl = Color(0xFFFCFBF8);

  /// Warm accent — italic headline words, asterisks, highlights (`--terra`).
  /// Deep amber so it reads as text and on filled buttons.
  static const Color clay = Color(0xFFB5701A);
  static const Color terra = clay;

  /// Bright brand amber — dots, badges, small highlights (Stitch bleiben-amber).
  static const Color amber = Color(0xFFF4AA35);
  static const Color champagne = Color(0xFFE5CFAA);
  static const Color creamBadge = Color(0xFFF9F5EE);

  /// Slate-blue secondary (Stitch light-secondary) and its container.
  static const Color secondary = Color(0xFF415C82);
  static const Color secondaryContainer = Color(0xFFDFEBFE);
  static const Color onSecondaryContainer = Color(0xFF2B3E58);

  /// Bronze tertiary — hover text, warm labels.
  static const Color tertiary = Color(0xFF785626);

  /// Emerald container (selected tiles, icon wells).
  static const Color primaryContainer = Color(0xFFD7E6D9);

  /// Text colour (`--ink`, Stitch on-surface).
  static const Color ink = Color(0xFF26364B);

  /// Soft tinted surfaces (`--sage`) and hairlines (`--border`).
  static const Color sage = Color(0xFFD7E6D9);
  static const Color sand = Color(0xFFFFF7E7);
  static const Color mist = Color(0xFFEDF1F8);
  static const Color border = Color(0xFFD8E0EC);
  static const Color borderStrong = Color(0xFFC7D2E2);
  static const Color muted = Color(0xFF4E5D75);

  /// Placeholder / disabled text.
  static const Color hint = Color(0xFF8592A6);

  /// Slightly lighter ink for secondary headings.
  static const Color inkSoft = Color(0xFF3A4A62);

  // Status colours, toned to the palette.
  static const Color success = Color(0xFF2E7D5B);
  static const Color successSoft = Color(0xFFE1F0E4);
  static const Color danger = Color(0xFFBA1A1A);
  static const Color dangerSoft = Color(0xFFFDE7E7);
  static const Color warningSoft = Color(0xFFFFF3DC);
  static const Color warningInk = Color(0xFF785626);

  /// Workspace canvas behind white surfaces (enterprise shell).
  static const Color canvas = Color(0xFFF7F8FC);

  // Stitch geometry: sm 6 · default 10 · md 12 · lg 18 · xl 24.
  static const double radiusButton = 12;
  static const double radiusCard = 18;
  static const double radiusField = 12;
  static const double radiusXl = 24;

  /// Glass-card fill: white → cool white → warm white (Stitch `.glass-card`).
  static const LinearGradient glassGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xF2FFFFFF), Color(0xEBF5F8FF), Color(0xE0FFF9EE)],
    stops: [0, 0.7, 1],
  );

  /// Soft blue → champagne wash used for offer / plan surfaces.
  static const LinearGradient offerGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFE3EDFC), Color(0xFFFDF9F1)],
  );

  /// Elevation used by glass surfaces (shadow-lg in Stitch).
  static const List<BoxShadow> softShadow = [
    BoxShadow(color: Color(0x1A26364B), blurRadius: 32, offset: Offset(0, 12)),
    BoxShadow(color: Color(0x0D26364B), blurRadius: 8, offset: Offset(0, 2)),
  ];

  static ThemeData get light {
    final base = ThemeData(
      useMaterial3: true,
      colorScheme: ColorScheme.fromSeed(
        seedColor: forest,
        primary: forest,
        onPrimary: Colors.white,
        primaryContainer: primaryContainer,
        onPrimaryContainer: forest,
        secondary: secondary,
        onSecondary: Colors.white,
        secondaryContainer: secondaryContainer,
        onSecondaryContainer: onSecondaryContainer,
        tertiary: tertiary,
        surface: paper,
        onSurface: ink,
        onSurfaceVariant: muted,
        outline: borderStrong,
        outlineVariant: border,
        error: danger,
        brightness: Brightness.light,
      ),
      scaffoldBackgroundColor: paper,
      dividerColor: border,
    );
    final buttonText = AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 14, letterSpacing: 0.2);
    final fieldBorder = OutlineInputBorder(
      borderRadius: BorderRadius.circular(radiusField),
      borderSide: const BorderSide(color: borderStrong),
    );
    return base.copyWith(
      textTheme: AppFonts.textTheme(base.textTheme).apply(bodyColor: ink, displayColor: ink),
      dividerTheme: const DividerThemeData(color: border, thickness: 1),
      appBarTheme: AppBarTheme(
        backgroundColor: const Color(0xF2FFFFFF),
        foregroundColor: ink,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        shape: const Border(bottom: BorderSide(color: border)),
        titleTextStyle: AppFonts.display(fontSize: 24, color: ink),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        border: fieldBorder,
        enabledBorder: fieldBorder,
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radiusField),
          borderSide: const BorderSide(color: forest, width: 1.6),
        ),
        errorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radiusField),
          borderSide: const BorderSide(color: danger),
        ),
        focusedErrorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radiusField),
          borderSide: const BorderSide(color: danger, width: 1.6),
        ),
        floatingLabelStyle: AppFonts.sans(color: secondary, fontWeight: FontWeight.w700),
        labelStyle: AppFonts.sans(color: muted),
        hintStyle: AppFonts.sans(color: hint),
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: forest,
          foregroundColor: Colors.white,
          elevation: 2,
          shadowColor: const Color(0x660E4C43),
          minimumSize: const Size.fromHeight(50),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusButton)),
          textStyle: buttonText,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: forest,
          foregroundColor: Colors.white,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusButton)),
          textStyle: buttonText,
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: secondary,
          backgroundColor: const Color(0xE0FFFFFF),
          side: const BorderSide(color: border),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusButton)),
          textStyle: buttonText,
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: forest,
          textStyle: buttonText,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        ),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(foregroundColor: ink, hoverColor: const Color(0x1A415C82)),
      ),
      cardTheme: CardThemeData(
        color: Colors.white,
        elevation: 1,
        shadowColor: const Color(0x3326364B),
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(radiusCard),
          side: const BorderSide(color: border),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusXl)),
        titleTextStyle: AppFonts.display(fontSize: 26, color: ink),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(radiusXl))),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: Colors.white,
        surfaceTintColor: Colors.transparent,
        elevation: 6,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: const BorderSide(color: border)),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: ink,
        contentTextStyle: AppFonts.sans(color: pearl),
        actionTextColor: amber,
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusButton)),
      ),
      tabBarTheme: TabBarThemeData(
        labelColor: forest,
        unselectedLabelColor: muted,
        indicatorColor: amber,
        dividerColor: border,
        labelStyle: AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 14, letterSpacing: 0.2),
        unselectedLabelStyle: AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 14, letterSpacing: 0.2),
      ),
      chipTheme: base.chipTheme.copyWith(
        backgroundColor: const Color(0xD9FFFFFF),
        selectedColor: secondaryContainer,
        side: const BorderSide(color: border),
        labelStyle: AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 13, color: muted),
        secondaryLabelStyle: AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 13, color: onSecondaryContainer),
        shape: const StadiumBorder(),
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Colors.white : borderStrong),
        trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? forest : Colors.white),
        trackOutlineColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? forest : borderStrong),
      ),
      checkboxTheme: CheckboxThemeData(
        fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? forest : null),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(4)),
      ),
      radioTheme: RadioThemeData(
        fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? forest : muted),
      ),
      navigationRailTheme: NavigationRailThemeData(
        backgroundColor: const Color(0xEBFFFFFF),
        indicatorColor: forest,
        selectedIconTheme: const IconThemeData(color: Colors.white),
        unselectedIconTheme: const IconThemeData(color: muted),
        selectedLabelTextStyle: AppFonts.sans(color: forest, fontWeight: FontWeight.w700, fontSize: 12),
        unselectedLabelTextStyle: AppFonts.sans(color: muted, fontWeight: FontWeight.w700, fontSize: 12),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: const Color(0xF2FFFFFF),
        surfaceTintColor: Colors.transparent,
        indicatorColor: primaryContainer,
        labelTextStyle: WidgetStatePropertyAll(AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 12, color: ink)),
      ),
      tooltipTheme: TooltipThemeData(
        decoration: BoxDecoration(color: ink, borderRadius: BorderRadius.circular(8)),
        textStyle: AppFonts.sans(color: pearl, fontSize: 12),
      ),
      progressIndicatorTheme: const ProgressIndicatorThemeData(color: forest),
    );
  }
}
