import Link from "next/link";
import { requireUser, startPath } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui";

export default async function NoAccessPage() {
  const user = await requireUser();
  return (
    <>
      <PageHeader title="You can't open this screen" description="Your account doesn't include it. Ask an administrator to add it under Users & access." />
      <Link href={await startPath(user)} className="text-brand-strong hover:underline">
        Go to a screen you can open
      </Link>
    </>
  );
}
