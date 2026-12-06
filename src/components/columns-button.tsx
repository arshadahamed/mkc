import { columnChoices, columnsFor, defaultColumns, SCREEN_COLUMNS, type ColumnScreen } from "@/lib/columns";
import type { SessionUser } from "@/lib/auth/session";
import { ColumnPicker } from "@/components/column-picker";

/** The "Columns" button for one screen, filled from the person's saved choice. */
export function ColumnsButton({ user, screen, at }: { user: SessionUser; screen: ColumnScreen; at?: "md" | "lg" }) {
  const isAdmin = user.role === "admin";
  return (
    <ColumnPicker
      screen={screen}
      choices={columnChoices(screen, isAdmin)}
      visible={columnsFor(user, screen)}
      defaults={defaultColumns(screen, isAdmin)}
      note={SCREEN_COLUMNS[screen].note}
      at={at}
    />
  );
}
