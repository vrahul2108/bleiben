import 'dart:ui' show FontFeature, Locale, Shadow;

import 'package:flutter/material.dart' show TextTheme;
import 'package:flutter/painting.dart';
import 'package:google_fonts/google_fonts.dart';

/// Bleiben type system (Stitch "Lumière" reference, docs/stitch):
/// * Body / UI text and labels: Lato.
/// * Headings (20px and up): Buenard 400 (700 for emphasis) with light negative tracking.
/// * Italic accents ("one calm calendar"): Buenard italic.
/// * Codes and small numerics: Red Hat Mono ([mono]).
///
/// [sans] and [display] mirror the GoogleFonts call signature so call sites
/// only change the function name.
class AppFonts {
  AppFonts._();

  /// Size at which UI text switches to the heading face.
  static const double headingFrom = 20;

  static TextStyle sans({
    TextStyle? textStyle,
    Color? color,
    Color? backgroundColor,
    double? fontSize,
    FontWeight? fontWeight,
    FontStyle? fontStyle,
    double? letterSpacing,
    double? wordSpacing,
    TextBaseline? textBaseline,
    double? height,
    Locale? locale,
    Paint? foreground,
    Paint? background,
    List<Shadow>? shadows,
    List<FontFeature>? fontFeatures,
    TextDecoration? decoration,
    Color? decorationColor,
    TextDecorationStyle? decorationStyle,
    double? decorationThickness,
  }) {
    final size = fontSize ?? textStyle?.fontSize;
    if (size != null && size >= headingFrom && fontStyle != FontStyle.italic) {
      return display(
        textStyle: textStyle,
        color: color,
        backgroundColor: backgroundColor,
        fontSize: fontSize,
        fontWeight: fontWeight,
        letterSpacing: letterSpacing,
        wordSpacing: wordSpacing,
        textBaseline: textBaseline,
        height: height,
        locale: locale,
        foreground: foreground,
        background: background,
        shadows: shadows,
        fontFeatures: fontFeatures,
        decoration: decoration,
        decorationColor: decorationColor,
        decorationStyle: decorationStyle,
        decorationThickness: decorationThickness,
      );
    }
    return GoogleFonts.lato(
      textStyle: textStyle,
      color: color,
      backgroundColor: backgroundColor,
      fontSize: fontSize,
      fontWeight: fontWeight,
      fontStyle: fontStyle,
      letterSpacing: letterSpacing,
      wordSpacing: wordSpacing,
      textBaseline: textBaseline,
      height: height,
      locale: locale,
      foreground: foreground,
      background: background,
      shadows: shadows,
      fontFeatures: fontFeatures,
      decoration: decoration,
      decorationColor: decorationColor,
      decorationStyle: decorationStyle,
      decorationThickness: decorationThickness,
    );
  }

  /// Headings: Buenard; italic → Buenard italic accent.
  static TextStyle display({
    TextStyle? textStyle,
    Color? color,
    Color? backgroundColor,
    double? fontSize,
    FontWeight? fontWeight,
    FontStyle? fontStyle,
    double? letterSpacing,
    double? wordSpacing,
    TextBaseline? textBaseline,
    double? height,
    Locale? locale,
    Paint? foreground,
    Paint? background,
    List<Shadow>? shadows,
    List<FontFeature>? fontFeatures,
    TextDecoration? decoration,
    Color? decorationColor,
    TextDecorationStyle? decorationStyle,
    double? decorationThickness,
  }) {
    final size = fontSize ?? textStyle?.fontSize ?? 24;
    if (fontStyle == FontStyle.italic) {
      return GoogleFonts.buenard(
        textStyle: textStyle,
        color: color,
        backgroundColor: backgroundColor,
        fontSize: fontSize,
        fontWeight: FontWeight.w400,
        fontStyle: FontStyle.italic,
        letterSpacing: letterSpacing ?? -size * 0.02,
        height: height,
        shadows: shadows,
        decoration: decoration,
        decorationColor: decorationColor,
      );
    }
    // Buenard ships 400 and 700: Stitch headlines are regular (400); only explicitly
    // bold headings (w700+) use the bold cut.
    final weight = switch (fontWeight) {
      FontWeight.w800 || FontWeight.w900 || FontWeight.w700 => FontWeight.w700,
      _ => FontWeight.w400,
    };
    return GoogleFonts.buenard(
      textStyle: textStyle,
      color: color,
      backgroundColor: backgroundColor,
      fontSize: fontSize,
      fontWeight: weight,
      letterSpacing: letterSpacing ?? -size * (size >= 40 ? 0.028 : 0.015),
      wordSpacing: wordSpacing,
      textBaseline: textBaseline,
      height: height,
      locale: locale,
      foreground: foreground,
      background: background,
      shadows: shadows,
      fontFeatures: fontFeatures,
      decoration: decoration,
      decorationColor: decorationColor,
      decorationStyle: decorationStyle,
      decorationThickness: decorationThickness,
    );
  }

  /// Monospace for booking codes, IDs and small tabular numerals.
  static TextStyle mono({Color? color, double? fontSize, FontWeight? fontWeight, double? letterSpacing, double? height}) =>
      GoogleFonts.redHatMono(color: color, fontSize: fontSize, fontWeight: fontWeight ?? FontWeight.w500, letterSpacing: letterSpacing ?? 0.5, height: height);

  static TextTheme textTheme(TextTheme base) {
    final body = GoogleFonts.latoTextTheme(base);
    TextStyle? head(TextStyle? s) => s == null ? null : display(textStyle: s);
    return body.copyWith(
      displayLarge: head(base.displayLarge),
      displayMedium: head(base.displayMedium),
      displaySmall: head(base.displaySmall),
      headlineLarge: head(base.headlineLarge),
      headlineMedium: head(base.headlineMedium),
      headlineSmall: head(base.headlineSmall),
      titleLarge: head(base.titleLarge),
    );
  }
}
