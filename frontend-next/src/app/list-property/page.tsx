"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useApp, useAuth } from "@/components/app-provider";
import { Loading } from "@/components/ui";
import type { Json } from "@/lib/api";
import { AddPropertyWizard } from "@/features/stays/add-property-wizard";
import { takeWizardDraft, wizardReturnTo } from "@/features/stays/wizard-route";

/** The add-property wizard (pushed over the homepage or Host Control Center in the Flutter app). */
function WizardPage() {
  const app = useApp();
  const auth = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const draftParam = params.get("draft");
  const [draft, setDraft] = useState<Json | null | undefined>(() => (draftParam ? undefined : null));
  // Sign-in lives in browser storage: render the same spinner as the server until mounted.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!draftParam || draft !== undefined || !auth.ready) return;
    const handed = takeWizardDraft(draftParam);
    if (handed) {
      setDraft(handed);
      return;
    }
    app.api
      .get(`/api/properties/${draftParam}`)
      .then(setDraft)
      .catch(() => setDraft(null));
  }, [app.api, auth.ready, draft, draftParam]);

  useEffect(() => {
    if (auth.ready && !auth.isSignedIn) router.replace("/login?mode=signup");
  }, [auth.ready, auth.isSignedIn, auth.version, router]);

  if (!mounted || !auth.ready || !auth.isSignedIn || draft === undefined) return <Loading style={{ height: "100vh" }} />;
  const exit = () => {
    const back = wizardReturnTo();
    if (back) router.replace(back);
    else router.back();
  };
  return <AddPropertyWizard initialDraft={draft} onExit={exit} />;
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <WizardPage />
    </Suspense>
  );
}
