import { isWaldeAgentClass } from './agent';
import type { AgentChatDefinition, AgentDefinition, AgentProfileDefinition } from './agent-definition';
import { RESERVED_AGENT_HANDLE, agentHandleOf } from './agent-handle';
import { MAX_AGENT_MODEL_LENGTH, MAX_BUSINESS_NAME_LENGTH, MAX_CHAT_DESCRIPTION_LENGTH, MAX_CHAT_NAME_LENGTH } from './agent-limits';
import { type WaldeAgentProfile, type WaldeAgentProfileClass, isWaldeAgentProfileClass } from './agent-profile';
import { MAX_AGENT_PROFILE_NAME_LENGTH } from './agent-task-name';
import { readAgentVoice } from './agent-voice';
import { cloudFileError, nameOfClassFile, readClassOfFile } from './cloud-class-file';
import { cloudSourcePathOf } from './cloud-source-path';
import { readJobRuntime } from './job-runtime-reader';
import { RESOURCE_NAME_PATTERN } from './resource-names';
import { RUNTIME_BRAND } from './task-runtime-declaration';
import { deriveUserPoolNameFromClass } from './user-pool-definition-reader';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudJobRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/** What a profile is read from beside its class. */
export interface AgentProfileSources {
  readonly filePath: string;
  /** The agents of the project, which name the one a profile runs. */
  readonly projectAgents: readonly Pick<AgentDefinition, 'name' | 'agentClass'>[];
}

/** The profile a refusal names. */
interface ProfileSubject {
  readonly name: string;
  readonly sources: AgentProfileSources;
}

/** The name of a profile's file. It is shorter than another file's, because the name of the profile's task contains it. */
function nameOfProfileFile(filePath: string): string {
  const fileName = cloudSourcePathOf(filePath).split('/').pop() ?? '';
  const name = fileName.replace(/\.ts$/, '');
  if (!RESOURCE_NAME_PATTERN.test(name) || name.length > MAX_AGENT_PROFILE_NAME_LENGTH) {
    throw cloudFileError(filePath, `a profile name has 1 to ${MAX_AGENT_PROFILE_NAME_LENGTH} lowercase letters, digits or inner dashes.`);
  }
  return nameOfClassFile(filePath);
}

function isText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= maxLength;
}

function readAgent(profile: WaldeAgentProfile, { name, sources }: ProfileSubject): string {
  const declared: unknown = profile.agent;
  if (!isWaldeAgentClass(declared)) {
    throw cloudFileError(sources.filePath, `"agent" of profile "${name}" must be a class that extends WaldeAgent.`);
  }
  const agent = sources.projectAgents.find((candidate) => candidate.agentClass === declared);
  if (agent === undefined) {
    throw cloudFileError(sources.filePath, `"agent" of profile "${name}" is the class "${declared.name}", which no file of dev/cloud/src/agents exports.`);
  }
  return agent.name;
}

function readModel(profile: WaldeAgentProfile, { name, sources }: ProfileSubject): string {
  const model: unknown = profile.model;
  if (typeof model !== 'string' || model.trim() === '') {
    throw cloudFileError(sources.filePath, `"model" of profile "${name}" must name a model, such as "anthropic/claude-opus-5-5".`);
  }
  if (model.length > MAX_AGENT_MODEL_LENGTH) {
    throw cloudFileError(sources.filePath, `"model" of profile "${name}" must have at most ${MAX_AGENT_MODEL_LENGTH} characters.`);
  }
  return model;
}

function readRuntime(profile: WaldeAgentProfile, { name, sources }: ProfileSubject): CloudJobRuntimeDescriptor {
  const refusal = (message: string): WaldeConfigurationError => cloudFileError(sources.filePath, `profile "${name}" ${message}`);
  const declared = profile.runtime as unknown;
  const runtime = (typeof declared === 'object' && declared !== null ? declared : {}) as Partial<Record<PropertyKey, unknown>>;
  if (runtime[RUNTIME_BRAND] !== true) {
    throw refusal('needs a "runtime". An agent runs in a container: use WaldeRuntime.job().');
  }
  if (runtime.kind !== 'job') {
    const shown = runtime.kind === 'container-pool' ? `container pool "${String(runtime.name)}"` : String(runtime.kind);
    throw refusal(`runs on ${shown}. An agent runs in a container: use WaldeRuntime.job().`);
  }
  return readJobRuntime({ declaredOptions: runtime.options, triggerKinds: [], refusal });
}

/** The member of the definition that holds the voice; none for a profile that declares none. */
function readVoice(profile: WaldeAgentProfile, { name, sources }: ProfileSubject): Pick<AgentProfileDefinition, 'voice'> {
  if (profile.voice === undefined) {
    return {};
  }
  const read = readAgentVoice(profile.voice);
  if ('problem' in read) {
    throw cloudFileError(sources.filePath, `"voice" of profile "${name}" ${read.problem}`);
  }
  return read;
}

/** Who reaches a chat beside the users of the account. The two members come together, because Walde tells these people who can read what they write. */
function readChatPools(
  { userPools, businessName }: Record<string, unknown>,
  { name, filePath }: { readonly name: string; readonly filePath: string },
): Pick<AgentChatDefinition, 'userPools' | 'businessName'> {
  if (userPools === undefined) {
    if (businessName !== undefined) {
      throw cloudFileError(filePath, `the chat of profile "${name}" has a "businessName" and no "userPools", so nobody would read it. Name the pools, or remove it.`);
    }
    return {};
  }
  const names = Array.isArray(userPools) ? userPools.map(deriveUserPoolNameFromClass) : [];
  if (names.length === 0 || !names.every((pool) => pool !== null)) {
    throw cloudFileError(filePath, `"userPools" of the chat of profile "${name}" must be a list with at least one class that extends WaldeUserPool, or absent.`);
  }
  const twice = names.find((pool, index) => names.indexOf(pool) !== index);
  if (twice !== undefined) {
    throw cloudFileError(filePath, `"userPools" of the chat of profile "${name}" names the user pool "${twice}" twice.`);
  }
  if (!isText(businessName, MAX_BUSINESS_NAME_LENGTH)) {
    throw cloudFileError(filePath, `the chat of profile "${name}" names user pools, so it needs a "businessName" of 1 to ${MAX_BUSINESS_NAME_LENGTH} characters. Walde tells the users under this name who can read what they write.`);
  }
  return { userPools: Object.freeze(names.sort()), businessName };
}

/** A chat as a profile declares it, with its handle. The scaffold of a profile checks what it is about to write here too. */
export function readAgentChat(declared: unknown, { name, filePath }: { readonly name: string; readonly filePath: string }): AgentChatDefinition {
  const members = (typeof declared === 'object' && declared !== null ? declared : {}) as Record<string, unknown>;
  const { name: chatName, description } = members;
  if (!isText(chatName, MAX_CHAT_NAME_LENGTH)) {
    throw cloudFileError(filePath, `the chat name of profile "${name}" must have 1 to ${MAX_CHAT_NAME_LENGTH} characters.`);
  }
  if (!isText(description, MAX_CHAT_DESCRIPTION_LENGTH)) {
    throw cloudFileError(filePath, `the chat description of profile "${name}" must have 1 to ${MAX_CHAT_DESCRIPTION_LENGTH} characters.`);
  }
  const handle = agentHandleOf(chatName);
  if (handle === '') {
    throw cloudFileError(filePath, `the chat name "${chatName}" of profile "${name}" needs at least one letter from a to z or one digit.`);
  }
  if (handle === RESERVED_AGENT_HANDLE) {
    throw cloudFileError(filePath, `the chat name "${chatName}" of profile "${name}" is reserved to Walde's own agent.`);
  }
  return Object.freeze({ name: chatName, description, handle, ...readChatPools(members, { name, filePath }) });
}

/**
 * `AgentProfileDefinitionReader` turns a profile into data. `fromModule`
 * applies the rules of the file and `fromClass` those of the members. Both
 * throw `WaldeConfigurationError` on the first broken rule, with a message that
 * starts with the file. Whether the site's environment offers the model is the
 * deploy's to say.
 */
export class AgentProfileDefinitionReader {
  fromModule(moduleNamespace: object, sources: AgentProfileSources): AgentProfileDefinition {
    nameOfProfileFile(sources.filePath);
    const profileClass = readClassOfFile({
      moduleNamespace,
      filePath: sources.filePath,
      baseClassName: 'WaldeAgentProfile',
      isClass: isWaldeAgentProfileClass,
    });
    return this.fromClass(profileClass, sources);
  }

  fromClass(profileClass: WaldeAgentProfileClass, sources: AgentProfileSources): AgentProfileDefinition {
    const name = nameOfProfileFile(sources.filePath);
    const profile = this.instantiate(profileClass, name, sources.filePath);
    const subject: ProfileSubject = { name, sources };
    return Object.freeze({
      name,
      profileClass,
      agent: readAgent(profile, subject),
      model: readModel(profile, subject),
      runtime: readRuntime(profile, subject),
      chat: profile.chat === undefined ? null : readAgentChat(profile.chat, { name, filePath: sources.filePath }),
      ...readVoice(profile, subject),
    });
  }

  private instantiate(profileClass: WaldeAgentProfileClass, name: string, filePath: string): WaldeAgentProfile {
    try {
      return new profileClass();
    } catch (error) {
      throw cloudFileError(filePath, `profile "${name}" cannot be created: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** Two chats of a project cannot have one handle: people reach a chat by it. */
export function assertDistinctChatHandles(profiles: readonly Pick<AgentProfileDefinition, 'name' | 'chat'>[]): void {
  const profilesByHandle = new Map<string, string>();
  for (const { name, chat } of [...profiles].sort((left, right) => (left.name < right.name ? -1 : 1))) {
    if (chat === null) {
      continue;
    }
    const first = profilesByHandle.get(chat.handle);
    if (first !== undefined) {
      throw new WaldeConfigurationError(
        `Profiles "${first}" and "${name}" have chat names that people would write the same way on WhatsApp: "@${chat.handle}". Change one.`,
        { profiles: [first, name], handle: chat.handle },
      );
    }
    profilesByHandle.set(chat.handle, name);
  }
}

/** One agent answers the users of a pool: a message from a phone names none. */
export function assertOneAgentForEachPool(profiles: readonly Pick<AgentProfileDefinition, 'name' | 'chat'>[]): void {
  const profilesByPool = new Map<string, string>();
  for (const { name, chat } of [...profiles].sort((left, right) => (left.name < right.name ? -1 : 1))) {
    for (const pool of chat?.userPools ?? []) {
      const first = profilesByPool.get(pool);
      if (first !== undefined) {
        throw new WaldeConfigurationError(
          `Profiles "${first}" and "${name}" both answer the users of the user pool "${pool}". One agent answers a pool: remove it from the "userPools" of the other.`,
          { profiles: [first, name], pool },
        );
      }
      profilesByPool.set(pool, name);
    }
  }
}
