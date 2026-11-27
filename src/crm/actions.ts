import {
  type CrmController,
  type FormState,
  type ServerWsEvent,
  type ToolCallRequest,
  type ToolResponsePayload,
} from '../types.js';
import { AsyncMutex } from '../utils/mutex.js';
import {
  validateAddEmailArgs,
  validateAddPhoneArgs,
  validateAddStreamNoteArgs,
  validateBrowseAccountsArgs,
  validateRemoveAccountArgs,
  validateRemoveEmailArgs,
  validateRemovePhoneArgs,
  validateSaveContactArgs,
  validateSelectAccountsArgs,
  validateSetAccountTitleArgs,
  validateSetPhoneTypeArgs,
  validateUpdateContactArgs,
} from '../utils/validation.js';
import { normalizeContactFields, normalizeEmail, normalizePhone } from './normalizer.js';

type ToolExecutionOutcome =
  | { cancelled: true }
  | { cancelled: false; response: ToolResponsePayload };

type ToolHandler = (
  args: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<Record<string, unknown>>;

export class CrmActionRunner {
  private readonly cancelledIds = new Set<string>();
  private readonly pendingControllers = new Map<string, AbortController>();
  private readonly handlers: Record<string, ToolHandler>;

  constructor(
    private readonly crm: CrmController,
    private readonly emit: (event: ServerWsEvent) => void,
    private readonly mutex: AsyncMutex = new AsyncMutex(),
  ) {
    this.handlers = {
      navigate_to_contacts_list: async () => {
        const nav = await this.crm.ensureContactsListView();
        this.emit({ type: 'state_update', formState: nav.formState });
        return { status: 'ready', currentView: nav.currentView, formState: nav.formState };
      },

      navigate_to_create_contact: async () => {
        const nav = await this.crm.ensureCreateContactView();
        this.emit({ type: 'state_update', formState: nav.formState });
        return { status: 'ready', currentView: nav.currentView, formState: nav.formState };
      },

      update_contact_fields: async (args, signal) => {
        const validated = validateUpdateContactArgs(args);
        if (!validated.ok) return this.validationError(validated.error);

        const updated = await this.crm.updateFields(normalizeContactFields(validated.value), signal);
        this.emit({ type: 'state_update', formState: updated.formState });
        return {
          status: 'updated',
          currentView: updated.currentView,
          updatedKeys: updated.updatedKeys,
          formState: updated.formState,
        };
      },

      add_additional_email: async (args, signal) => {
        const validated = validateAddEmailArgs(args);
        if (!validated.ok) return this.validationError(validated.error);
        return this.emitAndReturn(
          await this.crm.addAdditionalEmail(normalizeEmail(validated.value.email), signal),
        );
      },

      remove_email: async (args, signal) => {
        const validated = validateRemoveEmailArgs(args);
        if (!validated.ok) return this.validationError(validated.error);
        const target = {
          email:
            validated.value.email !== undefined
              ? normalizeEmail(validated.value.email)
              : undefined,
          index: validated.value.index,
        };
        return this.emitAndReturn(await this.crm.removeEmail(target, signal));
      },

      add_additional_phone: async (args, signal) => {
        const validated = validateAddPhoneArgs(args);
        if (!validated.ok) return this.validationError(validated.error);
        return this.emitAndReturn(
          await this.crm.addAdditionalPhone(
            normalizePhone(validated.value.phone),
            validated.value.phoneType,
            signal,
          ),
        );
      },

      set_phone_type: async (args, signal) => {
        const validated = validateSetPhoneTypeArgs(args);
        if (!validated.ok) return this.validationError(validated.error);
        const target = {
          phoneType: validated.value.phoneType,
          phone:
            validated.value.phone !== undefined
              ? normalizePhone(validated.value.phone)
              : undefined,
          index: validated.value.index,
        };
        return this.emitAndReturn(await this.crm.setPhoneType(target, signal));
      },

      remove_phone: async (args, signal) => {
        const validated = validateRemovePhoneArgs(args);
        if (!validated.ok) return this.validationError(validated.error);
        const target = {
          phone:
            validated.value.phone !== undefined
              ? normalizePhone(validated.value.phone)
              : undefined,
          index: validated.value.index,
        };
        return this.emitAndReturn(await this.crm.removePhone(target, signal));
      },

      browse_accounts: async (args, signal) => {
        const validated = validateBrowseAccountsArgs(args);
        if (!validated.ok) return this.validationError(validated.error);
        return this.emitAndReturn(await this.crm.browseAccounts(validated.value.query, signal));
      },

      select_accounts: async (args, signal) => {
        const validated = validateSelectAccountsArgs(args);
        if (!validated.ok) return this.validationError(validated.error);
        return this.emitAndReturn(await this.crm.selectAccounts(validated.value.names, signal));
      },

      remove_account: async (args, signal) => {
        const validated = validateRemoveAccountArgs(args);
        if (!validated.ok) return this.validationError(validated.error);
        return this.emitAndReturn(await this.crm.removeAccount(validated.value, signal));
      },

      set_account_title: async (args, signal) => {
        const validated = validateSetAccountTitleArgs(args);
        if (!validated.ok) return this.validationError(validated.error);
        return this.emitAndReturn(await this.crm.setAccountTitle(validated.value, signal));
      },

      close_accounts_modal: async (_args, signal) => {
        return this.emitAndReturn(await this.crm.closeAccountsModal(signal));
      },

      save_contact: async (args) => {
        const validated = validateSaveContactArgs(args);
        if (!validated.ok) return this.validationError(validated.error);

        const result = await this.crm.saveContact(validated.value.forceDuplicate);
        if (result.status === 'saved') {
          this.emit({ type: 'state_update', formState: result.savedContact });
        } else if (result.status === 'validation_error') {
          this.emit({ type: 'state_update', formState: result.formState });
        }
        return { ...result };
      },

      cancel_contact: async () => {
        return this.emitAndReturn(await this.crm.cancelContact());
      },

      add_stream_note: async (args) => {
        const validated = validateAddStreamNoteArgs(args);
        if (!validated.ok) {
          return { status: 'validation_error', reason: validated.error };
        }
        return { ...(await this.crm.addStreamNote(validated.value.note)) };
      },
    };
  }

  cancelCalls(ids: string[]): void {
    for (const id of ids) {
      this.cancelledIds.add(id);
      this.pendingControllers.get(id)?.abort();
    }
  }

  cancelAll(): void {
    for (const [id, controller] of this.pendingControllers) {
      this.cancelledIds.add(id);
      controller.abort();
    }
  }

  async executeToolCall(call: ToolCallRequest): Promise<ToolExecutionOutcome> {
    if (this.cancelledIds.has(call.id)) {
      this.emit({
        type: 'tool_event',
        id: call.id,
        name: call.name,
        args: call.args,
        status: 'cancelled',
      });
      return { cancelled: true };
    }

    const controller = new AbortController();
    this.pendingControllers.set(call.id, controller);
    const startedAt = Date.now();

    this.emit({
      type: 'tool_event',
      id: call.id,
      name: call.name,
      args: call.args,
      status: 'running',
    });

    try {
      const responsePayload = await this.mutex.runExclusive(async () => {
        if (this.cancelledIds.has(call.id) || controller.signal.aborted) {
          throw new DOMException('Tool call cancelled', 'AbortError');
        }
        return this.dispatchTool(call, controller.signal);
      }, controller.signal);

      if (this.cancelledIds.has(call.id)) {
        this.emit({
          type: 'tool_event',
          id: call.id,
          name: call.name,
          args: call.args,
          durationMs: Date.now() - startedAt,
          status: 'cancelled',
        });
        return { cancelled: true };
      }

      this.emit({
        type: 'tool_event',
        id: call.id,
        name: call.name,
        args: call.args,
        durationMs: Date.now() - startedAt,
        status: 'done',
      });

      const currentUrl = this.crm.getCurrentUrl();
      if (currentUrl) {
        this.emit({ type: 'url_update', url: currentUrl });
      }

      return {
        cancelled: false,
        response: {
          id: call.id,
          name: call.name,
          response: responsePayload,
        },
      };
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      if (
        this.cancelledIds.has(call.id) ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        this.emit({
          type: 'tool_event',
          id: call.id,
          name: call.name,
          args: call.args,
          durationMs,
          status: 'cancelled',
        });
        return { cancelled: true };
      }

      const message = err instanceof Error ? err.message : 'Tool execution failed.';
      this.emit({
        type: 'tool_event',
        id: call.id,
        name: call.name,
        args: call.args,
        durationMs,
        status: 'error',
        error: message,
      });

      return {
        cancelled: false,
        response: {
          id: call.id,
          name: call.name,
          response: { status: 'error', reason: message },
        },
      };
    } finally {
      this.pendingControllers.delete(call.id);
    }
  }

  private async validationError(reason: string): Promise<Record<string, unknown>> {
    return {
      status: 'validation_error',
      reason,
      formState: await this.crm.readFormState(),
    };
  }

  private emitAndReturn<T extends { formState: FormState }>(result: T): Record<string, unknown> {
    this.emit({ type: 'state_update', formState: result.formState });
    return { ...result };
  }

  private async dispatchTool(
    call: ToolCallRequest,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const handler = this.handlers[call.name];
    if (!handler) {
      return { status: 'error', reason: `Unknown tool: ${call.name}` };
    }
    return handler(call.args, signal);
  }
}
