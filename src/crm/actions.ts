import {
  type CrmController,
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

export class CrmActionRunner {
  private readonly cancelledIds = new Set<string>();
  private readonly pendingControllers = new Map<string, AbortController>();

  constructor(
    private readonly crm: CrmController,
    private readonly emit: (event: ServerWsEvent) => void,
    private readonly mutex: AsyncMutex = new AsyncMutex(),
  ) {}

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

      const durationMs = Date.now() - startedAt;
      this.emit({
        type: 'tool_event',
        id: call.id,
        name: call.name,
        args: call.args,
        durationMs,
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

  private async dispatchTool(
    call: ToolCallRequest,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    switch (call.name) {
      case 'navigate_to_contacts_list': {
        const nav = await this.crm.ensureContactsListView();
        this.emit({ type: 'state_update', formState: nav.formState });
        return {
          status: 'ready',
          currentView: nav.currentView,
          formState: nav.formState,
        };
      }

      case 'navigate_to_create_contact': {
        const nav = await this.crm.ensureCreateContactView();
        this.emit({ type: 'state_update', formState: nav.formState });
        return {
          status: 'ready',
          currentView: nav.currentView,
          formState: nav.formState,
        };
      }

      case 'update_contact_fields': {
        const validated = validateUpdateContactArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }

        const normalized = normalizeContactFields(validated.value);
        const updated = await this.crm.updateFields(normalized, signal);
        this.emit({ type: 'state_update', formState: updated.formState });
        return {
          status: 'updated',
          currentView: updated.currentView,
          updatedKeys: updated.updatedKeys,
          formState: updated.formState,
        };
      }

      case 'add_additional_email': {
        const validated = validateAddEmailArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }
        const normalizedEmail = normalizeEmail(validated.value.email);
        const result = await this.crm.addAdditionalEmail(normalizedEmail, signal);
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'remove_email': {
        const validated = validateRemoveEmailArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }
        const target = {
          email:
            validated.value.email !== undefined
              ? normalizeEmail(validated.value.email)
              : undefined,
          index: validated.value.index,
        };
        const result = await this.crm.removeEmail(target, signal);
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'add_additional_phone': {
        const validated = validateAddPhoneArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }
        const normalizedPhone = normalizePhone(validated.value.phone);
        const result = await this.crm.addAdditionalPhone(
          normalizedPhone,
          validated.value.phoneType,
          signal,
        );
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'set_phone_type': {
        const validated = validateSetPhoneTypeArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }
        const target = {
          phoneType: validated.value.phoneType,
          phone:
            validated.value.phone !== undefined
              ? normalizePhone(validated.value.phone)
              : undefined,
          index: validated.value.index,
        };
        const result = await this.crm.setPhoneType(target, signal);
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'remove_phone': {
        const validated = validateRemovePhoneArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }
        const target = {
          phone:
            validated.value.phone !== undefined
              ? normalizePhone(validated.value.phone)
              : undefined,
          index: validated.value.index,
        };
        const result = await this.crm.removePhone(target, signal);
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'browse_accounts': {
        const validated = validateBrowseAccountsArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }
        const result = await this.crm.browseAccounts(validated.value.query, signal);
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'select_accounts': {
        const validated = validateSelectAccountsArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }
        const result = await this.crm.selectAccounts(validated.value.names, signal);
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'remove_account': {
        const validated = validateRemoveAccountArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }
        const result = await this.crm.removeAccount(validated.value, signal);
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'set_account_title': {
        const validated = validateSetAccountTitleArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }
        const result = await this.crm.setAccountTitle(validated.value, signal);
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'close_accounts_modal': {
        const result = await this.crm.closeAccountsModal(signal);
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'save_contact': {
        const validated = validateSaveContactArgs(call.args);
        if (!validated.ok) {
          return {
            status: 'validation_error',
            reason: validated.error,
            formState: await this.crm.readFormState(),
          };
        }

        const result = await this.crm.saveContact(validated.value.forceDuplicate);
        if (result.status === 'saved') {
          this.emit({ type: 'state_update', formState: result.savedContact });
        } else if (result.status === 'validation_error') {
          this.emit({ type: 'state_update', formState: result.formState });
        }
        return { ...result };
      }

      case 'cancel_contact': {
        const result = await this.crm.cancelContact();
        this.emit({ type: 'state_update', formState: result.formState });
        return { ...result };
      }

      case 'add_stream_note': {
        const validated = validateAddStreamNoteArgs(call.args);
        if (!validated.ok) {
          return { status: 'validation_error', reason: validated.error };
        }
        const result = await this.crm.addStreamNote(validated.value.note);
        return { ...result };
      }

      default:
        return { status: 'error', reason: `Unknown tool: ${call.name}` };
    }
  }
}
