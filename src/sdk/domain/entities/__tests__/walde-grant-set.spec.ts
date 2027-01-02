import { describe, expect, it } from 'vitest';
import { z } from 'zod';


import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeWhatsApp } from '../channel-connectors';
import { WaldeCases } from '../grant/case-grant';
import { WaldeStripe } from '../stripe';
import { WaldeGrant } from '../grant/walde-grant';
import { WaldeStaff } from '../grant/walde-staff-grant';
import { WaldeUsage } from '../grant/walde-usage-grant';
import { WaldeGrantSet } from '../grant/walde-grant-set';
import { WaldeStore } from '../store';
import { WaldeFiles } from '../files';
import { WaldeFeed } from '../feed';
import { WaldeAuth } from '../auth-rule';
import { WaldeInput } from '../task-input';

class LeadsStore extends WaldeStore {}
class NotesStore extends WaldeStore {}

describe('WaldeGrantSet.fromPermissions', () => {
  it('refuses a value that is not an array, naming the handler and what was received', () => {
    for (const value of [undefined, null, 'read', 42, { store: LeadsStore }]) {
      if (value === undefined) {
        continue;
      }
      const attempt = (): unknown => WaldeGrantSet.fromPermissions(value, 'LeadForm');
      expect(attempt, String(value)).toThrow(WaldeConfigurationError);
      expect(attempt, String(value)).toThrow('The Cloud API handler LeadForm has an invalid "permissions" member');
    }
  });

  it('refuses an entry that is not a grant, naming what was received', () => {
    const attempt = (): unknown => WaldeGrantSet.fromPermissions([LeadsStore], 'LeadForm');
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow('The Cloud API handler LeadForm has an invalid entry in "permissions"');
    expect(attempt).toThrow('the class or function "LeadsStore"');
    expect(attempt).toThrow('Call LeadsStore.grant()');
  });

  it('refuses a plain object and a primitive entry', () => {
    for (const entry of [{ kind: 'store', resource: LeadsStore, capabilities: ['read'] }, 'read', 42, null]) {
      const attempt = (): unknown => WaldeGrantSet.fromPermissions([entry], 'LeadForm');
      expect(attempt, String(entry)).toThrow(WaldeConfigurationError);
      expect(attempt, String(entry)).toThrow('expected a grant built with .grant()');
    }
  });

  it('refuses a grant whose kind is not in the registry', () => {
    class UnknownGrant extends WaldeGrant<'queue', unknown, 'consume'> {
      constructor() {
        super('queue', {}, ['consume']);
      }
    }
    const attempt = (): unknown => WaldeGrantSet.fromPermissions([new UnknownGrant()], 'LeadForm');
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow('unknown kind "queue"');
  });

  it('refuses a grant whose resource is not a resource of its kind', () => {
    class NotAStore {}
    class BogusGrant extends WaldeGrant<'store', unknown, 'read'> {
      constructor() {
        super('store', NotAStore, ['read']);
      }
    }
    const attempt = (): unknown => WaldeGrantSet.fromPermissions([new BogusGrant()], 'LeadForm');
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow('declares a store grant for the class or function "NotAStore", which is not a valid store class');
  });

  it('refuses a grant that lists no capability, naming the class and the available calls', () => {
    const attempt = (): unknown => WaldeGrantSet.fromPermissions([LeadsStore.grant()], 'LeadForm');
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow('LeadsStore.grant() lists no capability; add .read(), .write() or both');
  });

  it('refuses a capability the kind does not offer', () => {
    class AdminGrant extends WaldeGrant<'store', typeof LeadsStore, 'read'> {
      constructor() {
        super('store', LeadsStore, ['admin']);
      }
    }
    const attempt = (): unknown => WaldeGrantSet.fromPermissions([new AdminGrant()], 'LeadForm');
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow('grants unknown capability "admin" on store "LeadsStore"');
    expect(attempt).toThrow('available capabilities are read, write');
  });

  it('an empty permissions array yields an empty set', () => {
    const set = WaldeGrantSet.fromPermissions([], 'LeadForm');
    expect(set.handlerName).toBe('LeadForm');
    expect(set.entries()).toEqual([]);
    expect(set.covers(LeadsStore, 'read')).toBe(false);
    expect(set.capabilitiesOf(LeadsStore)).toEqual([]);
  });

  it('merges two grants of one store into the union of their capabilities, in canonical order', () => {
    const set = WaldeGrantSet.fromPermissions(
      [LeadsStore.grant().write(), NotesStore.grant().read(), LeadsStore.grant().read()],
      'LeadForm',
    );
    expect(set.covers(LeadsStore, 'read')).toBe(true);
    expect(set.covers(LeadsStore, 'write')).toBe(true);
    expect(set.capabilitiesOf(LeadsStore)).toEqual(['read', 'write']);
    expect(set.capabilitiesOf(NotesStore)).toEqual(['read']);
    expect(set.entries()).toEqual([
      { kind: 'store', name: 'leads', capabilities: ['read', 'write'] },
      { kind: 'store', name: 'notes', capabilities: ['read'] },
    ]);
  });

  it('sorts entries by kind, then name', () => {
    const set = WaldeGrantSet.fromPermissions(
      [NotesStore.grant().read(), LeadsStore.grant().write()],
      'LeadForm',
    );
    expect(set.entries().map((entry) => entry.name)).toEqual(['leads', 'notes']);
  });

  it('the set and its outputs are frozen', () => {
    const set = WaldeGrantSet.fromPermissions([LeadsStore.grant().read()], 'LeadForm');
    expect(Object.isFrozen(set)).toBe(true);
    expect(Object.isFrozen(set.entries())).toBe(true);
    expect(Object.isFrozen(set.entries()[0])).toBe(true);
    expect(Object.isFrozen(set.entries()[0].capabilities)).toBe(true);
    expect(Object.isFrozen(set.capabilitiesOf(LeadsStore))).toBe(true);
  });

  it('covers an exact class object only', () => {
    const first = class FirstStore extends WaldeStore {};
    const second = class SecondStore extends WaldeStore {};
    const set = WaldeGrantSet.fromPermissions([first.grant().read()], 'LeadForm');
    expect(set.covers(first, 'read')).toBe(true);
    expect(set.covers(second, 'read')).toBe(false);
  });

  it('reads a file store grant, merging its capabilities and sorting it among the other kinds', () => {
    class ContractScans extends WaldeFiles {}
    const set = WaldeGrantSet.fromPermissions(
      [ContractScans.grant().write(), LeadsStore.grant().read(), ContractScans.grant().read()],
      'ScanUpload',
    );
    expect(set.covers(ContractScans, 'read')).toBe(true);
    expect(set.covers(ContractScans, 'write')).toBe(true);
    expect(set.capabilitiesOf(ContractScans)).toEqual(['read', 'write']);
    expect(set.entries()).toEqual([
      { kind: 'files', name: 'contract-scans', capabilities: ['read', 'write'] },
      { kind: 'store', name: 'leads', capabilities: ['read'] },
    ]);
  });

  it('refuses a file store grant with no capability', () => {
    class ContractScans extends WaldeFiles {}
    expect(() => WaldeGrantSet.fromPermissions([ContractScans.grant()], 'ScanUpload')).toThrow(WaldeConfigurationError);
  });

  it('reads a feed grant, and refuses one with no capability', () => {
    class OrderStatus extends WaldeFeed {
      readonly params = WaldeInput.none();
      readonly message = z.object({ status: z.string() });
      readonly auth = WaldeAuth.public();
    }
    const set = WaldeGrantSet.fromPermissions([OrderStatus.grant().publish()], 'ShipOrder');
    expect(set.covers(OrderStatus, 'publish')).toBe(true);
    expect(set.entries()).toEqual([{ kind: 'feed', name: 'order-status', capabilities: ['publish'] }]);
    expect(() => WaldeGrantSet.fromPermissions([OrderStatus.grant()], 'ShipOrder')).toThrow(WaldeConfigurationError);
  });

  it('joins the grants on the cases of the site into one entry, in the order of their capabilities', () => {
    const grant = WaldeCases.grant().runs().read().read();
    expect(grant.capabilities).toEqual(['read', 'runs']);
    expect(Object.isFrozen(grant)).toBe(true);
    const set = WaldeGrantSet.fromPermissions([grant, WaldeCases.grant().delete().manage().write()], 'SupportPage');
    expect(set.entries()).toEqual([{ kind: 'case', name: 'cases', capabilities: ['read', 'write', 'manage', 'runs', 'delete'] }]);
    expect(set.covers(WaldeCases, 'manage')).toBe(true);
  });

  it('refuses a grant on the cases without a capability, and one on a subclass, which is no other set of cases', () => {
    expect(() => WaldeGrantSet.fromPermissions([WaldeCases.grant()], 'SupportPage')).toThrow(
      'declares an empty grant: WaldeCases.grant() lists no capability; add .read(), .write(), .manage(), .runs(), .delete().',
    );
    class OrderCases extends WaldeCases {}
    expect(WaldeGrantSet.fromPermissions([OrderCases.grant().read()], 'SupportPage').covers(OrderCases, 'read')).toBe(false);
  });

  it('reads the grant on the WhatsApp numbers of the stage, and names the class that a project writes when it is empty', () => {
    const grant = WaldeWhatsApp.grant().send().send();
    expect(Object.isFrozen(grant)).toBe(true);
    const set = WaldeGrantSet.fromPermissions([grant, WaldeWhatsApp.grant().send()], 'AnswerCustomer');
    expect(set.entries()).toEqual([{ kind: 'whatsapp', name: 'default', capabilities: ['send'] }]);
    expect(() => WaldeGrantSet.fromPermissions([WaldeWhatsApp.grant()], 'AnswerCustomer')).toThrow(
      'declares an empty grant: WaldeWhatsApp.grant() lists no capability; add .send().',
    );
  });

  it('reads the grant on the Stripe account of the stage, where no capability brings another', () => {
    const grant = WaldeStripe.grant().refund().read().refund();
    expect(Object.isFrozen(grant)).toBe(true);
    expect(WaldeGrantSet.fromPermissions([grant, WaldeStripe.grant().write()], 'Charge').entries()).toEqual([{ kind: 'stripe', name: 'default', capabilities: ['read', 'write', 'refund'] }]);
    expect(WaldeGrantSet.fromPermissions([WaldeStripe.grant().write()], 'Charge').entries()).toEqual([{ kind: 'stripe', name: 'default', capabilities: ['write'] }]);
    expect(() => WaldeGrantSet.fromPermissions([WaldeStripe.grant()], 'Charge')).toThrow(
      'declares an empty grant: WaldeStripe.grant() lists no capability; add .read(), .write(), .refund().',
    );
  });

  it("reads the grant to notify Walde's staff, which has one resource and one capability", () => {
    const grant = WaldeStaff.grant().notify().notify();
    expect(Object.isFrozen(grant)).toBe(true);
    const set = WaldeGrantSet.fromPermissions([grant, WaldeStaff.grant().notify()], 'CheckImport');
    expect(set.entries()).toEqual([{ kind: 'walde-staff', name: 'default', capabilities: ['notify'] }]);
    expect(set.covers(WaldeStaff, 'notify')).toBe(true);
    expect(() => WaldeGrantSet.fromPermissions([WaldeStaff.grant()], 'CheckImport')).toThrow(
      'declares an empty grant: WaldeStaff.grant() lists no capability; add .notify().',
    );
    class OurStaff extends WaldeStaff {}
    expect(WaldeGrantSet.fromPermissions([OurStaff.grant().notify()], 'CheckImport').covers(OurStaff, 'notify')).toBe(false);
  });

  it('reads the grant on the usage of runs, which has one resource and one capability', () => {
    const grant = WaldeUsage.grant().read().read();
    expect(Object.isFrozen(grant)).toBe(true);
    const set = WaldeGrantSet.fromPermissions([grant, WaldeUsage.grant().read()], 'ReadUsage');
    expect(set.entries()).toEqual([{ kind: 'usage', name: 'default', capabilities: ['read'] }]);
    expect(set.covers(WaldeUsage, 'read')).toBe(true);
    expect(() => WaldeGrantSet.fromPermissions([WaldeUsage.grant()], 'ReadUsage')).toThrow(
      'declares an empty grant: WaldeUsage.grant() lists no capability; add .read().',
    );
  });
});
