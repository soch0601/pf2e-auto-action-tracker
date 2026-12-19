import { logError } from "../logger.ts";
import { MovementManager } from "../MovementManager.ts";
import { translate } from "../i18n.ts";

export class ChatMessageService {
    /**
     * Delete a single chat message by ID safely.
     */
    static async deleteMessage(msgId: string): Promise<void> {
        const msg = game.messages.get(msgId);
        if (msg) {
            try {
                await (msg as any).delete({});
            } catch (err) {
                logError(`ChatMessageService | FAILED to delete message ${msgId}:`, err);
            }
        }
    }

    /**
     * Delete multiple chat messages by IDs.
     */
    static async deleteMessages(msgIds: string[]): Promise<void> {
        await Promise.allSettled(msgIds.map(id => this.deleteMessage(id)));
    }

    /**
     * Checks whether the current user is permitted to see a chat message (by document or message ID).
     * Returns true if no matching ChatMessage exists (e.g., synthetic move/manual entries).
     */
    static canCurrentUserSeeMessage(messageOrId: any): boolean {
        const message = typeof messageOrId === "string"
            ? (globalThis as any).game?.messages?.get?.(messageOrId)
            : messageOrId;
        if (!message) return true;

        const userId = (globalThis as any).game?.user?.id;
        const isGM = Boolean((globalThis as any).game?.user?.isGM);
        const isAuthor = message.author?.id === userId;
        const whisper = Array.isArray(message.whisper) ? message.whisper : [];
        const isWhisperedToMe = whisper.includes(userId || "");
        const isPublic = whisper.length === 0 && !message.blind;

        return isGM || isAuthor || isWhisperedToMe || isPublic;
    }

    /**
     * Returns true if the msgId corresponds to a clickable chat message (excludes System, manual, and movement entries).
     */
    static isClickableMessageId(msgId: string | undefined): msgId is string {
        if (!msgId) return false;
        return msgId !== "System" && !msgId.startsWith("manual-") && !MovementManager.isMoveAction(msgId);
    }

    /**
     * Activates the chat sidebar tab and scrolls to/highlights the given message if permitted.
     */
    static async focusMessage(msgId: string | undefined): Promise<void> {
        if (!this.isClickableMessageId(msgId)) return;

        const message = (globalThis as any).game?.messages?.get?.(msgId);
        if (message && !this.canCurrentUserSeeMessage(message)) {
            (globalThis as any).ui?.notifications?.warn?.(translate("UI.Notify.SecretActionBlocked"));
            return;
        }

        await (globalThis as any).ui?.sidebar?.activateTab?.("chat");
        this.scrollToAndHighlightMessage(msgId, !!message);
    }

    private static scrollToAndHighlightMessage(msgId: string, hasMessageInCollection: boolean): void {
        if (hasMessageInCollection) {
            const li = document.querySelector(`[data-message-id="${msgId}"]`) as HTMLElement | null;
            if (li) {
                this.highlightChatElement(li, "pf2e-action-highlight", 4000);
            }
            return;
        }

        // If it's not in the DOM, flush the chat log and retry after lazy loading
        (globalThis as any).ui?.chat?.scrollStep?.(0);
        setTimeout(() => {
            const retryLi = document.querySelector(`[data-message-id="${msgId}"]`) as HTMLElement | null;
            if (retryLi) {
                this.highlightChatElement(retryLi, "highlight", 2000);
            } else {
                (globalThis as any).ui?.notifications?.info?.(translate("UI.Notify.HistoryTooFar"));
            }
        }, 250);
    }

    private static highlightChatElement(element: HTMLElement, highlightClass: string, durationMs: number): void {
        element.scrollIntoView({ behavior: "smooth", block: "center" });
        element.classList.add(highlightClass);
        setTimeout(() => element.classList.remove(highlightClass), durationMs);
    }
}
