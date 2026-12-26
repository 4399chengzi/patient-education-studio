import type { ChatMessage } from "@/types/workshop";

export type ChatGroupPosition = "single" | "first" | "middle" | "last";

export interface ChatEntry {
  message: ChatMessage;
  position: ChatGroupPosition;
  showTime: boolean;
}

const MESSAGE_GAP_MS = 5 * 60 * 1000;
const TIME_SEPARATOR_GAP_MS = 5 * 60 * 1000;

const parsedTime = (at?: string): number | null => {
  if (!at) return null;
  const value = new Date(at).getTime();
  return Number.isFinite(value) ? value : null;
};

const sameCalendarDay = (left: number, right: number): boolean => {
  const a = new Date(left);
  const b = new Date(right);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
};

const sameGroup = (prev: ChatMessage, next: ChatMessage): boolean => {
  if (prev.role !== next.role) return false;
  const prevAt = parsedTime(prev.at);
  const nextAt = parsedTime(next.at);
  if (prevAt === null || nextAt === null) return true;
  if (nextAt < prevAt) return false;
  if (!sameCalendarDay(prevAt, nextAt)) return false;
  if (nextAt - prevAt > MESSAGE_GAP_MS) return false;
  const prevTask = prev.generationConfirmation?.id;
  const nextTask = next.generationConfirmation?.id;
  if (prevTask && nextTask && prevTask !== nextTask) return false;
  return true;
};

export function buildChatEntries(messages: ChatMessage[]): ChatEntry[] {
  const continuedFromPrev: boolean[] = messages.map((message, index) =>
    index > 0 ? sameGroup(messages[index - 1], message) : false,
  );
  return messages.map((message, index) => {
    const continuesPrev = continuedFromPrev[index];
    const continuesNext = index + 1 < messages.length ? continuedFromPrev[index + 1] : false;
    let position: ChatGroupPosition = "single";
    if (continuesPrev && continuesNext) position = "middle";
    else if (continuesPrev) position = "last";
    else if (continuesNext) position = "first";

    const at = parsedTime(message.at);
    let showTime = false;
    if (at !== null) {
      if (index === 0) {
        showTime = true;
      } else {
        const prevAt = parsedTime(messages[index - 1].at);
        if (prevAt === null) showTime = true;
        else if (!sameCalendarDay(prevAt, at) || at - prevAt >= TIME_SEPARATOR_GAP_MS) showTime = true;
      }
    }
    return { message, position, showTime };
  });
}

const pad2 = (value: number): string => String(value).padStart(2, "0");

const sameDayAs = (left: Date, right: Date): boolean =>
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate();

export function timeSeparatorLabel(at?: string, now: Date = new Date()): string {
  const date = new Date(at ?? "");
  if (Number.isNaN(date.getTime())) return "";
  const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (sameDayAs(date, now)) return clock;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDayAs(date, yesterday)) return `昨天 ${clock}`;
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`;
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${clock}`;
}

export function fullTimeLabel(at?: string): string {
  const date = new Date(at ?? "");
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function formatMediaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${pad2(total % 60)}`;
}
