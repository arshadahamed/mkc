import { getCurrentUser } from "@/lib/auth/session";
import { getBrand } from "@/lib/branding";
import { NotFoundView } from "@/components/not-found-view";

/** A customer, bill or item that doesn't exist (any more), shown inside the app's menu. */
export default async function AppNotFound() {
  const [brand, user] = await Promise.all([getBrand(), getCurrentUser()]);
  return <NotFoundView brand={brand} user={user} variant="shell" />;
}
