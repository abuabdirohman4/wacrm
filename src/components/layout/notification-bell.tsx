"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, Loader2, UserPlus } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import {
  fetchNotifications,
  type NotificationList,
} from "@/lib/notifications/fetch-notifications";
import { notificationText } from "@/lib/notifications/notification-text";
import { getDateLocale } from "@/i18n/date-locale";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Notification } from "@/types";

const TYPE_ICON: Record<Notification["type"], typeof Bell> = {
  conversation_assigned: UserPlus,
};

const PREVIEW_LIMIT = 8;

/** Header bell: unread badge, latest notifications in a dropdown, link to the full page. */
export function NotificationBell() {
  const t = useTranslations("Notifications");
  const dateLocale = getDateLocale(useLocale());
  const router = useRouter();
  const { accountId } = useAuth();
  const unread = useUnreadNotifications();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<NotificationList | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    try {
      setList(await fetchNotifications(createClient(), accountId, PREVIEW_LIMIT));
    } catch {
      setList({ rows: [], actorNames: {}, contactNames: {} });
    }
  }, [accountId]);

  // Refresh while open, and whenever the unread count moves (new or read elsewhere).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) void load();
  }, [open, unread, load]);

  const markRead = async (n: Notification) => {
    if (n.read_at) return;
    const { error } = await createClient()
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", n.id)
      .is("read_at", null);
    if (error) toast.error(t("markReadFailed"));
  };

  const markAllRead = async () => {
    if (!accountId || unread === 0) return;
    setMarkingAll(true);
    const { error } = await createClient()
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("account_id", accountId)
      .is("read_at", null);
    setMarkingAll(false);
    if (error) toast.error(t("markAllFailed"));
    else void load();
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        aria-label={t("title")}
        className="relative flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none data-popup-open:bg-muted"
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span
            aria-label={t("unread")}
            className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-white"
          >
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className="w-80 max-w-[calc(100vw-1rem)] bg-popover p-0 text-popover-foreground ring-border"
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <p className="text-sm font-semibold text-foreground">{t("title")}</p>
          <button
            type="button"
            onClick={markAllRead}
            disabled={unread === 0 || markingAll}
            className="flex items-center gap-1 text-xs font-medium text-primary hover:underline disabled:pointer-events-none disabled:opacity-40"
          >
            {markingAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCheck className="h-3.5 w-3.5" />
            )}
            {t("markAllRead")}
          </button>
        </div>
        <DropdownMenuSeparator className="m-0 bg-border" />
        <div className="max-h-96 overflow-y-auto py-1">
          {list === null ? (
            <div className="flex h-24 items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
            </div>
          ) : list.rows.length === 0 ? (
            <div className="flex flex-col items-center px-4 py-8 text-center">
              <Bell className="h-6 w-6 text-muted-foreground" />
              <p className="mt-2 text-sm font-medium text-foreground">{t("emptyTitle")}</p>
            </div>
          ) : (
            list.rows.map((n) => {
              const Icon = TYPE_ICON[n.type] ?? Bell;
              const isUnread = !n.read_at;
              const copy = notificationText(
                n,
                {
                  actor: n.actor_user_id ? list.actorNames[n.actor_user_id] : undefined,
                  contact: n.contact_id ? list.contactNames[n.contact_id] : undefined,
                },
                t,
              );
              return (
                <DropdownMenuItem
                  key={n.id}
                  onClick={() => {
                    void markRead(n);
                    if (n.conversation_id) router.push(`/inbox?c=${n.conversation_id}`);
                  }}
                  className={cn(
                    "mx-1 items-start gap-3 rounded-md px-2 py-2",
                    isUnread && "bg-primary/5",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg",
                      isUnread ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                    )}
                    aria-hidden
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span
                        className={cn(
                          "truncate text-sm font-medium",
                          isUnread ? "text-foreground" : "text-muted-foreground",
                        )}
                      >
                        {copy.title}
                      </span>
                      {isUnread && (
                        <span className="h-2 w-2 flex-shrink-0 rounded-full bg-primary" />
                      )}
                    </span>
                    {copy.body && (
                      <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                        {copy.body}
                      </span>
                    )}
                    <span className="mt-0.5 block text-[11px] text-muted-foreground/70">
                      {formatDistanceToNow(new Date(n.created_at), {
                        locale: dateLocale,
                        addSuffix: true,
                      })}
                    </span>
                  </span>
                </DropdownMenuItem>
              );
            })
          )}
        </div>
        <DropdownMenuSeparator className="m-0 bg-border" />
        <DropdownMenuItem
          render={<Link href="/notifications" />}
          className="justify-center rounded-none py-2.5 text-sm font-medium text-primary"
        >
          {t("viewAll")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
