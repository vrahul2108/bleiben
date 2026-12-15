import 'package:flutter/material.dart';

/// Page header band: the screen's title row with a hairline underneath
/// (matches `.page-head` in the web app).
class PageHeader extends StatelessWidget {
  const PageHeader({super.key, required this.child, this.bottomGap = 18});

  final Widget child;
  final double bottomGap;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: EdgeInsets.only(bottom: bottomGap),
      padding: const EdgeInsets.only(bottom: 16),
      decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFD8E0EC)))),
      child: child,
    );
  }
}

/// White panel that groups a screen's search and filters
/// (matches `.toolbar` in the web app).
class Toolbar extends StatelessWidget {
  const Toolbar({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0xFFD8E0EC)),
        boxShadow: const [BoxShadow(color: Color(0x0D26364B), blurRadius: 2, offset: Offset(0, 1))],
      ),
      child: child,
    );
  }
}

/// Elevated white panel for focused flows (listing wizard steps, sign-in card,
/// account panes). Matches `.wizard-panel`, `.auth-card` and `.pane` on the web.
class SurfacePanel extends StatelessWidget {
  const SurfacePanel({super.key, required this.child, this.radius = 20, this.padding});

  final Widget child;
  final double radius;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    final narrow = MediaQuery.sizeOf(context).width < 700;
    return Container(
      padding: padding ?? (narrow ? const EdgeInsets.symmetric(horizontal: 16, vertical: 24) : const EdgeInsets.symmetric(horizontal: 48, vertical: 40)),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(narrow ? 16 : radius),
        border: Border.all(color: const Color(0xFFD8E0EC)),
        boxShadow: const [
          BoxShadow(color: Color(0x1426364B), blurRadius: 24, offset: Offset(0, 8)),
          BoxShadow(color: Color(0x0A26364B), blurRadius: 6, offset: Offset(0, 2)),
        ],
      ),
      // Own Material so list tiles inside show their ink and hover.
      child: Material(type: MaterialType.transparency, child: child),
    );
  }
}

/// Filter fields in equal columns: as many as fit at [minWidth] each (at
/// least two on phones), so a filter bar never wraps into a ragged row.
class FilterGrid extends StatelessWidget {
  const FilterGrid({super.key, required this.children, this.minWidth = 170, this.maxCols = 6, this.gap = 12});

  final List<Widget> children;
  final double minWidth;
  final int maxCols;
  final double gap;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, c) {
      var cols = ((c.maxWidth + gap) / (minWidth + gap)).floor().clamp(1, maxCols);
      if (cols < 2 && c.maxWidth >= 300) cols = 2;
      return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        for (var i = 0; i < children.length; i += cols) ...[
          if (i > 0) SizedBox(height: gap),
          Row(children: [
            for (var j = i; j < i + cols; j++) ...[
              if (j > i) SizedBox(width: gap),
              Expanded(child: j < children.length ? children[j] : const SizedBox()),
            ],
          ]),
        ],
      ]);
    });
  }
}
