"use client";

import { HostControlCenter } from "@/features/host/host-control-center";

/** /host opens the Dashboard first. */
export default function HostPage() {
  return <HostControlCenter initialSection="dashboard" />;
}
