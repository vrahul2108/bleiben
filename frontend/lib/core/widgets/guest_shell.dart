import 'package:flutter/material.dart';

import '../../features/home/home_sections.dart' show BleibenWordmark;
import '../theme/app_fonts.dart';
import '../theme/app_theme.dart';

/// Stitch guest chrome and building blocks (docs/stitch): the "Stay beyond
/// ordinary" strip, the floating glass navbar, the footer, glass cards,
/// boxed fields, chips and the type scale. Pure presentation — callers pass
/// their own handlers, so behaviour stays where it was.

/// Which nav link is underlined.
enum GuestNavLink { home, stays, hosts }

const _outlineVariant = Color(0xFFD8E0EC);
const _surfaceContainer = Color(0xFFEDF1F8);

class GuestText {
  static TextStyle display(double size, {Color color = AppTheme.ink}) => AppFonts.display(fontSize: size, height: 1.06, color: color, fontWeight: FontWeight.w400);
  static TextStyle headline(double size, {Color color = AppTheme.ink}) => AppFonts.display(fontSize: size, height: 1.15, color: color, fontWeight: FontWeight.w400);
  static TextStyle eyebrow({Color color = AppTheme.tertiary}) => AppFonts.sans(fontSize: 11, height: 1.3, letterSpacing: 1.5, fontWeight: FontWeight.w700, color: color);
  static TextStyle label({Color color = AppTheme.secondary}) => AppFonts.sans(fontSize: 12, height: 1.3, letterSpacing: 0.3, fontWeight: FontWeight.w700, color: color);
  static TextStyle bodySm({Color color = AppTheme.muted}) => AppFonts.sans(fontSize: 12, height: 1.5, color: color);
}

/// Eyebrow label: tiny, uppercase, letter-spaced, bronze.
class Eyebrow extends StatelessWidget {
  const Eyebrow(this.text, {super.key, this.color = AppTheme.tertiary});
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) => Text(text.toUpperCase(), maxLines: 1, overflow: TextOverflow.ellipsis, style: GuestText.eyebrow(color: color));
}

/// The glass card surface (white → cool → warm gradient, white hairline, soft shadow).
class GlassCard extends StatelessWidget {
  const GlassCard({super.key, required this.child, this.padding = const EdgeInsets.all(20), this.radius = 18, this.border, this.onTap});
  final Widget child;
  final EdgeInsetsGeometry padding;
  final double radius;
  final BoxBorder? border;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final box = Container(
      padding: padding,
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xEDFFFFFF), Color(0xE6F5F8FF), Color(0xD1FFF9EE)],
          stops: [0, 0.7, 1],
        ),
        borderRadius: BorderRadius.circular(radius),
        border: border ?? Border.all(color: Colors.white),
        boxShadow: const [BoxShadow(color: Color(0x2026364B), blurRadius: 34, offset: Offset(0, 14), spreadRadius: -14)],
      ),
      child: child,
    );
    if (onTap == null) return box;
    return MouseRegion(cursor: SystemMouseCursors.click, child: GestureDetector(onTap: onTap, child: box));
  }
}

/// A boxed field (Stitch search): icon + label on top, value below.
class StitchField extends StatelessWidget {
  const StitchField({super.key, required this.icon, required this.label, this.value, this.child, this.onTap, this.trailing});
  final IconData icon;
  final String label;
  final String? value;
  final Widget? child;
  final VoidCallback? onTap;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: const Color(0xCCF5F8FD),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: const BorderSide(color: _outlineVariant)),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Row(children: [
                  Icon(icon, size: 15, color: AppTheme.muted),
                  const SizedBox(width: 6),
                  Flexible(child: Text(label, overflow: TextOverflow.ellipsis, style: GuestText.label())),
                ]),
                const SizedBox(height: 2),
                child ?? Text(value ?? '', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppFonts.sans(fontSize: 14, color: AppTheme.ink)),
              ]),
            ),
            if (trailing != null) trailing!,
          ]),
        ),
      ),
    );
  }
}

/// Pill chip; selected = secondary container.
class StitchChip extends StatelessWidget {
  const StitchChip({super.key, required this.label, this.icon, this.selected = false, this.onTap});
  final String label;
  final IconData? icon;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final fg = selected ? AppTheme.onSecondaryContainer : AppTheme.muted;
    return Material(
      color: selected ? AppTheme.secondaryContainer : const Color(0xE6F5F8FD),
      shape: StadiumBorder(side: BorderSide(color: selected ? const Color(0xFFC7D2E2) : _outlineVariant)),
      child: InkWell(
        customBorder: const StadiumBorder(),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            if (icon != null) ...[Icon(icon, size: 15, color: fg), const SizedBox(width: 6)],
            Text(label, style: AppFonts.sans(fontSize: 12, letterSpacing: 0.3, fontWeight: FontWeight.w700, color: fg)),
          ]),
        ),
      ),
    );
  }
}

/// Small "View stay" style button (secondary container, 6px radius).
class SoftButton extends StatelessWidget {
  const SoftButton({super.key, required this.label, this.onTap});
  final String label;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Material(
        color: AppTheme.secondaryContainer,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6), side: const BorderSide(color: _outlineVariant)),
        child: InkWell(
          borderRadius: BorderRadius.circular(6),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            child: Text(label, style: GuestText.label(color: AppTheme.onSecondaryContainer)),
          ),
        ),
      );
}

/// Strip + floating glass nav. [trailing] is the page's account button.
class GuestNavBar extends StatelessWidget {
  const GuestNavBar({super.key, this.active, required this.trailing, this.onLogo});
  final GuestNavLink? active;
  final Widget trailing;
  final VoidCallback? onLogo;

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final nav = Navigator.of(context);

    return SafeArea(
      bottom: false,
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Padding(
          padding: EdgeInsets.fromLTRB(width >= 560 ? 24 : 10, width >= 560 ? 16 : 10, width >= 560 ? 24 : 10, 0),
          child: Container(
            constraints: const BoxConstraints(maxWidth: 1232),
            padding: EdgeInsets.symmetric(horizontal: width >= 560 ? 20 : 10, vertical: 10),
            decoration: BoxDecoration(
              gradient: const LinearGradient(colors: [Color(0xE6FFFFFF), Color(0xCCF7FAFF), Color(0xBDF2EDDF)], stops: [0, 0.58, 1]),
              borderRadius: BorderRadius.circular(width >= 560 ? 24 : 18),
              border: Border.all(color: Colors.white),
              boxShadow: const [BoxShadow(color: Color(0x2E26364B), blurRadius: 30, offset: Offset(0, 10), spreadRadius: -8)],
            ),
            child: Row(children: [
              InkWell(
                key: const Key('guest-logo'),
                borderRadius: BorderRadius.circular(12),
                onTap: onLogo ?? () => nav.pushNamedAndRemoveUntil('/', (_) => false),
                child: Container(
                  padding: const EdgeInsets.fromLTRB(8, 6, 12, 6),
                  decoration: BoxDecoration(color: AppTheme.creamBadge, borderRadius: BorderRadius.circular(12), border: Border.all(color: Colors.white)),
                  child: const BleibenWordmark(),
                ),
              ),
              const Spacer(),
              trailing,
            ]),
          ),
        ),
      ]),
    );
  }
}

/// Stitch footer: logo badge, links, a short note.
class GuestFooter extends StatelessWidget {
  const GuestFooter({super.key});
  @override
  Widget build(BuildContext context) {
    final nav = Navigator.of(context);
    return Container(
      margin: const EdgeInsets.only(top: 72),
      padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
      decoration: const BoxDecoration(color: _surfaceContainer, border: Border(top: BorderSide(color: _outlineVariant))),
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 24,
        runSpacing: 16,
        children: [
          Container(
            padding: const EdgeInsets.fromLTRB(8, 6, 12, 6),
            decoration: BoxDecoration(color: AppTheme.creamBadge, borderRadius: BorderRadius.circular(12), border: Border.all(color: Colors.white)),
            child: const BleibenWordmark(),
          ),
          Wrap(spacing: 20, children: [
            TextButton(onPressed: () => nav.pushNamed('/stays'), child: const Text('Explore stays')),
            TextButton(onPressed: () => nav.pushNamedAndRemoveUntil('/', (_) => false), child: const Text('For hosts')),
          ]),
          Text('© ${DateTime.now().year} Bleiben · Stay beyond ordinary', style: GuestText.bodySm()),
        ],
      ),
    );
  }
}

/// Page canvas: pearl with soft blue / champagne light.
class GuestCanvas extends StatelessWidget {
  const GuestCanvas({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) => DecoratedBox(
        decoration: const BoxDecoration(
          color: Color(0xFFF7F8FC),
          gradient: RadialGradient(center: Alignment(-0.9, -0.4), radius: 1.1, colors: [Color(0x9ED8E6FF), Color(0x00F7F8FC)]),
        ),
        child: DecoratedBox(
          decoration: const BoxDecoration(gradient: RadialGradient(center: Alignment(0.9, 0.1), radius: 0.9, colors: [Color(0x8AEFE0C5), Color(0x00F7F8FC)])),
          child: child,
        ),
      );
}

/// Centred, max 1280 wide, 24px gutters (14 on phones).
class GuestWrap extends StatelessWidget {
  const GuestWrap({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final pad = MediaQuery.sizeOf(context).width >= 560 ? 24.0 : 14.0;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1280),
        child: Padding(padding: EdgeInsets.symmetric(horizontal: pad), child: child),
      ),
    );
  }
}
