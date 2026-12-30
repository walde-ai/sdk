import { z } from 'zod';

import { WaldeAgent, type WaldeAgentClass } from '../agent';
import { WaldeAgentProfile, type WaldeAgentProfileClass } from '../agent-profile';
import { WaldeModel } from '../model-capability';
import { WaldeAgentStep, type WaldeAgentStepClass } from '../agent-step';
import { WaldeSkill } from '../skill';
import { WaldeStore } from '../store';
import { WaldeRuntime } from '../task-runtime-declaration';
import { WaldeTool } from '../tool';

export class OrdersStore extends WaldeStore<{ id: string }> {
  static readonly partitionKey = 'id' as const;
}

export class GetOrder extends WaldeTool<unknown, string> {
  readonly description = 'Reads an order.';
  readonly inputSchema = z.object({});
  readonly outputSchema = z.string();
  readonly permissions = [OrdersStore.grant().read()];
  async handler(): Promise<string> {
    return 'ok';
  }
}

export class RecordRefund extends WaldeTool<unknown, string> {
  readonly description = 'Records a refund.';
  readonly inputSchema = z.object({});
  readonly outputSchema = z.string();
  readonly permissions = [OrdersStore.grant().write()];
  async handler(): Promise<string> {
    return 'ok';
  }
}

export class ReadSheet extends WaldeTool<unknown, string> {
  readonly description = 'Reads a photographed sheet.';
  readonly inputSchema = z.object({});
  readonly outputSchema = z.string();
  readonly needs = [WaldeModel.IMAGES];
  async handler(): Promise<string> {
    return 'ok';
  }
}

export class Refunds extends WaldeSkill {
  readonly tools = [RecordRefund];
}

export class Support extends WaldeAgent {
  readonly instructions = 'You answer questions about orders.';
  readonly tools = [GetOrder];
  readonly skills = [Refunds];
}

export const PROJECT_TOOLS = [{ toolClass: GetOrder, toolName: 'get_order' }, { toolClass: RecordRefund, toolName: 'record_refund' }, { toolClass: ReadSheet, toolName: 'read_sheet' }];
export const PROJECT_SKILLS = [{ skillClass: Refunds, name: 'refunds' }];

/** A class of the name given, with the members given over those of a sound agent. */
export function agentClassWith(members: object, name = 'Support'): WaldeAgentClass {
  class Agent extends WaldeAgent {
    readonly instructions = 'You help.';
    constructor() {
      super();
      Object.assign(this, members);
    }
  }
  Object.defineProperty(Agent, 'name', { value: name });
  return Agent;
}

/** A class of the name given, with the members given over those of a sound profile of `Support`. */
export function profileClassWith(members: object, name = 'SupportChat'): WaldeAgentProfileClass {
  class Profile extends WaldeAgentProfile {
    readonly agent = Support;
    readonly model = 'anthropic/claude-opus-5-5';
    readonly runtime = WaldeRuntime.job({ size: 'c1.medium' });
    constructor() {
      super();
      Object.assign(this, members);
    }
  }
  Object.defineProperty(Profile, 'name', { value: name });
  return Profile;
}

/** The profile that `PROJECT_PROFILES` names. */
export const SupportChat = profileClassWith({});
export const PROJECT_PROFILES = [{ name: 'support-chat', profileClass: SupportChat, agent: 'support' }];

/** A class of the name given, with the members given over those of a sound agent step. */
export function stepClassWith(members: object, name = 'Classify'): WaldeAgentStepClass {
  class Step extends WaldeAgentStep<unknown, unknown> {
    readonly inputSchema = z.object({ message: z.string() });
    readonly outputSchema = z.object({ kind: z.enum(['order', 'unclear']) });
    readonly agent = SupportChat;
    readonly goal = 'Classify the request.';
    constructor() {
      super();
      Object.assign(this, members);
    }
  }
  Object.defineProperty(Step, 'name', { value: name });
  return Step;
}
