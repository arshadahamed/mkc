import { getCurrentUser } from "@/lib/auth/session";
import { getBrand } from "@/lib/branding";
import { NotFoundView } from "@/components/not-found-view";

/** Addresses that don't exist anywhere in the app (signed in or not). */
export default async function NotFound() {
  const [brand, user] = await Promise.all([getBrand(), getCurrentUser()]);
  return <NotFoundView brand={brand} user={user} variant="full" />;
}
