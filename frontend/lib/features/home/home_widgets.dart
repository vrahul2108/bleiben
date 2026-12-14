import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:bleiben/core/theme/app_fonts.dart';

import '../../core/theme/app_theme.dart';

/// Breakpoints and spacing shared by every homepage section.
class HomeLayout {
  static const double maxWidth = 1200;

  static double width(BuildContext context) => MediaQuery.sizeOf(context).width;
  static bool isWide(BuildContext context) => width(context) >= 980;
  static bool isMedium(BuildContext context) => width(context) >= 640;
  static double gutter(BuildContext context) => isMedium(context) ? 32 : 18;
}

/// Neutral palette used alongside [AppTheme] on the marketing pages.
class HomeColors {
  /// Card surface (white on the paper page background).
  static const Color paper = Colors.white;

  /// Soft sage tint for chips, inputs and highlighted rows.
  static const Color mist = Color(0xFFEDF1F8);
  static const Color line = Color(0xFFD8E0EC);
  static const Color muted = Color(0xFF4E5D75);

  /// Dark sections (offer bar, CTA band): deep emerald (web `--night`).
  static const Color night = Color(0xFF0B3B34);
  static const Color danger = Color(0xFFBA1A1A);
  static const Color success = Color(0xFF2E7D5B);
}

/// Full-width band with a centred, width-capped content column.
class SectionShell extends StatelessWidget {
  const SectionShell({
    super.key,
    required this.child,
    this.background = HomeColors.paper,
    this.gradient,
    this.vertical = 96,
  });

  final Widget child;
  final Color background;
  final Gradient? gradient;
  final double vertical;

  @override
  Widget build(BuildContext context) {
    final medium = HomeLayout.isMedium(context);
    final alt = background == HomeColors.mist && gradient == null;
    final band = Container(
      width: double.infinity,
      decoration: alt
          ? const BoxDecoration(
              color: AppTheme.paper,
              border: Border(top: BorderSide(color: HomeColors.line), bottom: BorderSide(color: HomeColors.line)),
            )
          : BoxDecoration(color: background, gradient: gradient),
      padding: EdgeInsets.symmetric(
        horizontal: HomeLayout.gutter(context),
        vertical: medium ? vertical : vertical * 0.6,
      ),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: HomeLayout.maxWidth),
          child: child,
        ),
      ),
    );
    if (!alt) return band;
    return Stack(children: [
      band,
      Positioned.fill(child: IgnorePointer(child: CustomPaint(painter: _BandGridPainter()))),
    ]);
  }
}

/// Faint 56px grid that fades out toward the bottom of an alternate band.
class _BandGridPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final fadeTo = size.height * 0.85;
    for (double y = 0; y < fadeTo; y += 56) {
      final a = (1 - y / fadeTo).clamp(0.0, 1.0);
      canvas.drawLine(Offset(0, y), Offset(size.width, y), Paint()..color = AppTheme.ink.withValues(alpha: 0.04 * a));
    }
    for (double x = 0; x < size.width; x += 56) {
      final shader = LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [AppTheme.ink.withValues(alpha: 0.04), AppTheme.ink.withValues(alpha: 0)],
      ).createShader(Rect.fromLTWH(0, 0, 1, fadeTo));
      canvas.drawLine(Offset(x, 0), Offset(x, fadeTo), Paint()..shader = shader);
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// Small uppercase label shown above section headlines.
class Eyebrow extends StatelessWidget {
  const Eyebrow(this.text, {super.key, this.color = AppTheme.clay});

  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(width: 28, height: 2, decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(2))),
        const SizedBox(width: 12),
        Flexible(
          child: Text(
            text.toUpperCase(),
            style: AppFonts.sans(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              letterSpacing: 1.6,
              color: color == AppTheme.clay ? AppTheme.ink : color,
            ),
          ),
        ),
      ],
    );
  }
}

/// Bold sans headline with an italic serif accent phrase.
class AccentHeadline extends StatelessWidget {
  const AccentHeadline({
    super.key,
    required this.lead,
    required this.accent,
    this.trail = '',
    this.size = 44,
    this.align = TextAlign.start,
    this.dark = false,
    this.accentColor = AppTheme.clay,
  });

  final String lead;
  final String accent;
  final String trail;
  final double size;
  final TextAlign align;
  final bool dark;
  final Color accentColor;

  @override
  Widget build(BuildContext context) {
    final scale = HomeLayout.isMedium(context) ? 1.0 : 0.66;
    final fontSize = size * scale;
    final base = AppFonts.display(
      fontSize: fontSize,
      fontWeight: FontWeight.w500,
      height: 1.1,
      color: dark ? Colors.white : AppTheme.ink,
    );
    return Text.rich(
      TextSpan(
        children: [
          TextSpan(text: lead, style: base),
          TextSpan(
            text: accent,
            style: AppFonts.display(
              fontSize: fontSize,
              fontStyle: FontStyle.italic,
              fontWeight: FontWeight.w500,
              height: 1.12,
              color: accentColor,
            ),
          ),
          if (trail.isNotEmpty) TextSpan(text: trail, style: base),
        ],
      ),
      textAlign: align,
    );
  }
}

/// Eyebrow + headline + supporting paragraph.
class SectionIntro extends StatelessWidget {
  const SectionIntro({
    super.key,
    required this.eyebrow,
    required this.lead,
    required this.accent,
    this.trail = '',
    this.subtitle,
    this.centered = true,
    this.dark = false,
  });

  final String eyebrow;
  final String lead;
  final String accent;
  final String trail;
  final String? subtitle;
  final bool centered;
  final bool dark;

  @override
  Widget build(BuildContext context) {
    final sub = subtitle == null
        ? null
        : Text(subtitle!, style: AppFonts.sans(fontSize: 16.5, height: 1.75, color: dark ? Colors.white70 : HomeColors.muted));
    final head = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Eyebrow(eyebrow),
        const SizedBox(height: 16),
        AccentHeadline(lead: lead, accent: accent, trail: trail, dark: dark),
      ],
    );
    // Wide screens: editorial split (headline left, paragraph right, hairline below).
    if (centered && HomeLayout.isWide(context)) {
      return Container(
        padding: const EdgeInsets.only(bottom: 28),
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: dark ? Colors.white24 : HomeColors.line))),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(flex: 6, child: head),
            const SizedBox(width: 56),
            Expanded(flex: 4, child: sub ?? const SizedBox()),
          ],
        ),
      );
    }
    return Align(
      alignment: Alignment.centerLeft,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 760),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [head, if (sub != null) ...[const SizedBox(height: 16), sub]],
        ),
      ),
    );
  }
}

/// Rounded call-to-action button used across the page.
class PillButton extends StatefulWidget {
  const PillButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.filled = true,
    this.icon,
    this.dense = false,
    this.background = AppTheme.forest,
    this.foreground = Colors.white,
  });

  final String label;
  final VoidCallback onPressed;
  final bool filled;
  final IconData? icon;
  final bool dense;

  /// A light background marks a button placed on a dark band.
  final Color background;
  final Color foreground;

  @override
  State<PillButton> createState() => _PillButtonState();
}

/// Same family as the hero buttons: filled = solid with a terra icon badge,
/// outline = white with a hairline (translucent on dark bands).
class _PillButtonState extends State<PillButton> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final w = widget;
    final onDark = w.background.computeLuminance() > 0.8;
    final badge = w.filled && w.icon != null && !w.dense;
    const cream = Color(0xFFFCFBF8);
    final Color bg;
    final Color fg;
    final Color border;
    if (w.filled) {
      bg = onDark ? (_hover ? Colors.white : cream) : (_hover ? Color.lerp(w.background, Colors.black, 0.08)! : w.background);
      fg = onDark ? AppTheme.forest : w.foreground;
      border = bg;
    } else if (onDark) {
      bg = Colors.white.withValues(alpha: _hover ? 0.1 : 0.04);
      fg = cream;
      border = cream.withValues(alpha: _hover ? 0.6 : 0.3);
    } else {
      bg = Colors.white;
      fg = _hover ? AppTheme.forest : AppTheme.ink;
      border = _hover ? AppTheme.forest : HomeColors.line;
    }
    final height = w.dense ? 42.0 : 52.0;
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      child: GestureDetector(
        onTap: w.onPressed,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 200),
          height: height,
          transform: Matrix4.translationValues(0, _hover ? -1 : 0, 0),
          padding: EdgeInsets.fromLTRB(w.dense ? 16 : (badge ? 22 : 20), 0, badge ? 8 : (w.dense ? 16 : 20), 0),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(w.dense ? 12 : 14),
            border: Border.all(color: border),
            boxShadow: [
              if (w.filled)
                BoxShadow(color: Color(_hover ? 0x521B4435 : 0x401B4435), blurRadius: _hover ? 30 : 24, offset: Offset(0, _hover ? 14 : 10))
              else if (!onDark)
                BoxShadow(color: Color(_hover ? 0x14203C31 : 0x0D203C31), blurRadius: _hover ? 24 : 2, offset: Offset(0, _hover ? 8 : 1)),
            ],
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (!w.filled && w.icon != null) ...[Icon(w.icon, size: 18, color: fg), const SizedBox(width: 10)],
              Flexible(
                child: Text(w.label,
                    overflow: TextOverflow.ellipsis, style: AppFonts.sans(fontSize: w.dense ? 14.5 : 15.5, fontWeight: FontWeight.w600, color: fg)),
              ),
              if (badge) ...[
                const SizedBox(width: 10),
                AnimatedContainer(
                  duration: const Duration(milliseconds: 250),
                  transform: Matrix4.translationValues(_hover ? 3 : 0, 0, 0),
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(color: AppTheme.terra, borderRadius: BorderRadius.circular(10)),
                  child: Icon(w.icon, size: 18, color: Colors.white),
                ),
              ] else if (w.filled && w.icon != null) ...[
                const SizedBox(width: 8),
                Icon(w.icon, size: 16, color: fg),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// White card with a hairline border and soft shadow.
class SurfaceCard extends StatelessWidget {
  const SurfaceCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(24),
    this.color = HomeColors.paper,
    this.radius = AppTheme.radiusCard,
    this.borderColor = HomeColors.line,
    this.elevated = true,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final Color color;
  final double radius;
  final Color borderColor;
  final bool elevated;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(radius),
        border: Border.all(color: borderColor),
        boxShadow: elevated ? const [BoxShadow(color: Color(0x1426364B), blurRadius: 24, offset: Offset(0, 8)), BoxShadow(color: Color(0x0A26364B), blurRadius: 6, offset: Offset(0, 2))] : const [BoxShadow(color: Color(0x0D26364B), blurRadius: 2, offset: Offset(0, 1))],
      ),
      child: Material(type: MaterialType.transparency, child: child),
    );
  }
}

/// Icon + text row used for feature bullets.
class BulletLine extends StatelessWidget {
  const BulletLine(
    this.text, {
    super.key,
    this.icon = Icons.check_rounded,
    this.iconColor = AppTheme.forest,
    this.textColor = AppTheme.ink,
  });

  final String text;
  final IconData icon;
  final Color iconColor;
  final Color textColor;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 22,
            height: 22,
            margin: const EdgeInsets.only(top: 1),
            decoration: BoxDecoration(
              color: iconColor.withValues(alpha: 0.12),
              shape: BoxShape.circle,
            ),
            child: Icon(icon, size: 14, color: iconColor),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              text,
              style: AppFonts.sans(
                fontSize: 15.5,
                height: 1.45,
                color: textColor,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Tinted rounded square holding an icon.
class IconBadge extends StatelessWidget {
  const IconBadge(
    this.icon, {
    super.key,
    this.color = AppTheme.forest,
    this.size = 44,
  });

  final IconData icon;
  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(size * 0.3),
      ),
      child: Icon(icon, color: color, size: size * 0.5),
    );
  }
}

/// Lays children out in equal-width columns that collapse on narrow screens.
class ResponsiveGrid extends StatelessWidget {
  const ResponsiveGrid({
    super.key,
    required this.children,
    this.minItemWidth = 260,
    this.maxColumns = 3,
    this.spacing = 20,
  });

  final List<Widget> children;
  final double minItemWidth;
  final int maxColumns;
  final double spacing;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final width = constraints.maxWidth;
        final fit = ((width + spacing) / (minItemWidth + spacing)).floor();
        final columns = math.max(1, math.min(maxColumns, fit));
        final itemWidth = (width - spacing * (columns - 1)) / columns;
        return Wrap(
          spacing: spacing,
          runSpacing: spacing,
          children: [
            for (final child in children)
              SizedBox(width: itemWidth, child: child),
          ],
        );
      },
    );
  }
}

/// Gives a fixed-size mockup horizontal scrolling when the screen is narrower.
class MinWidthScroll extends StatelessWidget {
  const MinWidthScroll(
      {super.key, required this.minWidth, required this.child});

  final double minWidth;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        if (constraints.maxWidth >= minWidth) return child;
        return SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: SizedBox(width: minWidth, child: child),
        );
      },
    );
  }
}
