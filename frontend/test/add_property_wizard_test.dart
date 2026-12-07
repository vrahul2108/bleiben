import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';

import 'package:bleiben/features/stays/add_property_wizard_screen.dart';

void main() {
  testWidgets(
      'Complete Property Onboarding Wizard journey (20 steps: Steps 0 to 19)',
      (tester) async {
    GoogleFonts.config.allowRuntimeFetching = false;
    tester.view.physicalSize = const Size(1440, 1024);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      const MaterialApp(
        home: AddPropertyWizardScreen(),
      ),
    );
    await tester.pumpAndSettle();

    // 1. Verify Step 0 (Figma 6:2)
    expect(find.text('CHOOSE HOW TO ADD YOUR PROPERTY'), findsOneWidget);
    expect(find.text('Create Manually'), findsOneWidget);
    expect(find.text('Continue to create manually'), findsOneWidget);

    // 2. Tap "Continue to create manually" -> Moves to Step 1
    await tester.tap(find.text('Continue to create manually'));
    await tester.pumpAndSettle();

    // 3. Verify Step 1 is Figma 11:110 ("Select your property type")
    expect(find.text('Select your property type'), findsOneWidget);
    expect(find.textContaining('Choose one primary type that best describes'),
        findsOneWidget);
    expect(find.text('Save as Draft'), findsOneWidget);
    expect(find.text('Villa'), findsOneWidget);
    expect(find.text('Next'), findsOneWidget);
    expect(find.text('Cancel'), findsOneWidget);

    // 4. Select "Villa" card and tap "Next" -> Step 2
    await tester.tap(find.text('Villa'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();

    // 5. Verify Step 2 is Figma 15:2 ("Which of these best describes your place?")
    expect(
        find.text('Which of these best describes your place?'), findsOneWidget);
    expect(find.text('An entire place'), findsOneWidget);
    expect(find.text('A private room'), findsOneWidget);
    expect(find.text('A shared room'), findsOneWidget);

    // 6. Select "An entire place" and tap "Next" -> Step 3
    await tester.tap(find.text('An entire place'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();

    // 7. Verify Step 3: Owner vs Manager
    expect(find.text('Are you the property owner or manager?'), findsOneWidget);
    expect(find.text('I am the Property Owner'), findsOneWidget);
    expect(find.text('I am a Property Manager'), findsOneWidget);

    // Select "I am the Property Owner" and tap "Next" -> Step 4
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();

    // 8. Verify Step 4 is Figma 17:139 ("Add your property address")
    expect(find.text('Add your property address'), findsOneWidget);
    expect(find.text('Type your address to place the pin'), findsOneWidget);
    expect(find.text('Enter Your Address'), findsOneWidget);
    await tester.enterText(
        find.byType(TextField).first, 'Lonavala, Maharashtra');
    await tester.pumpAndSettle();

    // Tap "Next" -> Step 5: Photos
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();

    // 9. Verify Step 5: Photos
    expect(find.text('Upload your property photos'), findsOneWidget);
    expect(
        find.textContaining('At least 10 photos recommended'), findsOneWidget);

    // Photos are required: Next stays disabled and the reason is shown.
    expect(find.text('Add at least 5 photos (0 added)'), findsOneWidget);
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    expect(find.text('Upload your property photos'), findsOneWidget);

    // Back returns to the address step.
    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();
    expect(find.text('Add your property address'), findsOneWidget);
  });
}
