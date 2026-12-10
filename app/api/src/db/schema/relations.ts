import { defineRelations } from 'drizzle-orm';
import * as cache from './cache.js';
import * as devices from './devices.js';
import * as files from './files.js';
import * as identity from './identity.js';
import * as jobs from './jobs.js';
import * as storage from './storage.js';
import * as synchronization from './synchronization.js';
import * as system from './system.js';
import * as transfers from './transfers.js';

const tables = {
  ...system,
  ...identity,
  ...devices,
  ...storage,
  ...files,
  ...cache,
  ...transfers,
  ...jobs,
  ...synchronization,
};

export const relations = defineRelations(tables, (r) => ({
  users: {
    identities: r.many.userIdentities({
      from: r.users.id,
      to: r.userIdentities.userId,
    }),
    devices: r.many.devices({ from: r.users.id, to: r.devices.userId }),
  },
  userIdentities: {
    user: r.one.users({
      from: r.userIdentities.userId,
      to: r.users.id,
      optional: false,
    }),
  },
  devices: {
    owner: r.one.users({
      from: r.devices.userId,
      to: r.users.id,
      optional: false,
    }),
    endpoints: r.many.deviceEndpoints({
      from: r.devices.id,
      to: r.deviceEndpoints.deviceId,
    }),
    credentials: r.many.deviceCredentials({
      from: r.devices.id,
      to: r.deviceCredentials.deviceId,
    }),
    volumes: r.many.storageVolumes({
      from: r.devices.id,
      to: r.storageVolumes.deviceId,
    }),
    syncGenerations: r.many.syncGenerations({
      from: r.devices.id,
      to: r.syncGenerations.deviceId,
    }),
  },
  deviceCredentials: {
    device: r.one.devices({
      from: r.deviceCredentials.deviceId,
      to: r.devices.id,
      optional: false,
    }),
  },
  deviceEndpoints: {
    device: r.one.devices({
      from: r.deviceEndpoints.deviceId,
      to: r.devices.id,
      optional: false,
    }),
    network: r.one.networkSettings({
      from: r.deviceEndpoints.networkId,
      to: r.networkSettings.id,
      optional: false,
    }),
  },
  pairingTokens: {
    creator: r.one.users({
      from: r.pairingTokens.createdBy,
      to: r.users.id,
      optional: false,
    }),
    consumer: r.one.devices({
      from: r.pairingTokens.consumedBy,
      to: r.devices.id,
    }),
  },
  storageVolumes: {
    device: r.one.devices({
      from: r.storageVolumes.deviceId,
      to: r.devices.id,
      optional: false,
    }),
    locations: r.many.storageLocations({
      from: r.storageVolumes.id,
      to: r.storageLocations.volumeId,
    }),
  },
  storageLocations: {
    volume: r.one.storageVolumes({
      from: r.storageLocations.volumeId,
      to: r.storageVolumes.id,
      optional: false,
    }),
    entries: r.many.files({
      from: r.storageLocations.id,
      to: r.files.locationId,
    }),
    copies: r.many.fileLocations({
      from: r.storageLocations.id,
      to: r.fileLocations.locationId,
    }),
  },
  files: {
    location: r.one.storageLocations({
      from: r.files.locationId,
      to: r.storageLocations.id,
      optional: false,
    }),
    parent: r.one.files({
      from: [r.files.parentId, r.files.locationId],
      to: [r.files.id, r.files.locationId],
      alias: 'fileHierarchy',
    }),
    children: r.many.files({
      from: [r.files.id, r.files.locationId],
      to: [r.files.parentId, r.files.locationId],
      alias: 'fileHierarchy',
    }),
    versions: r.many.fileVersions({
      from: r.files.id,
      to: r.fileVersions.fileId,
    }),
    currentVersion: r.one.fileVersions({
      from: r.files.id,
      to: r.fileVersions.fileId,
      where: { isCurrent: true },
    }),
    pins: r.many.pinnedFiles({ from: r.files.id, to: r.pinnedFiles.fileId }),
  },
  fileVersions: {
    file: r.one.files({
      from: r.fileVersions.fileId,
      to: r.files.id,
      optional: false,
    }),
    locations: r.many.fileLocations({
      from: r.fileVersions.id,
      to: r.fileLocations.versionId,
    }),
    previews: r.many.filePreviews({
      from: r.fileVersions.id,
      to: r.filePreviews.versionId,
    }),
    cachedRanges: r.many.cacheEntries({
      from: r.fileVersions.id,
      to: r.cacheEntries.versionId,
    }),
  },
  fileLocations: {
    version: r.one.fileVersions({
      from: r.fileLocations.versionId,
      to: r.fileVersions.id,
      optional: false,
    }),
    storage: r.one.storageLocations({
      from: r.fileLocations.locationId,
      to: r.storageLocations.id,
      optional: false,
    }),
  },
  filePreviews: {
    version: r.one.fileVersions({
      from: r.filePreviews.versionId,
      to: r.fileVersions.id,
      optional: false,
    }),
  },
  cacheEntries: {
    version: r.one.fileVersions({
      from: r.cacheEntries.versionId,
      to: r.fileVersions.id,
      optional: false,
    }),
  },
  pinnedFiles: {
    user: r.one.users({
      from: r.pinnedFiles.userId,
      to: r.users.id,
      optional: false,
    }),
    file: r.one.files({
      from: r.pinnedFiles.fileId,
      to: r.files.id,
      optional: false,
    }),
  },
  transfers: {
    source: r.one.devices({
      from: r.transfers.sourceDeviceId,
      to: r.devices.id,
      optional: false,
    }),
    destination: r.one.devices({
      from: r.transfers.destinationDeviceId,
      to: r.devices.id,
      optional: false,
    }),
    location: r.one.storageLocations({
      from: r.transfers.destinationLocationId,
      to: r.storageLocations.id,
      optional: false,
    }),
    reservation: r.one.storageReservations({
      from: r.transfers.id,
      to: r.storageReservations.transferId,
    }),
    sessions: r.many.uploadSessions({
      from: r.transfers.id,
      to: r.uploadSessions.transferId,
    }),
    jobs: r.many.jobs({ from: r.transfers.id, to: r.jobs.transferId }),
  },
  storageReservations: {
    transfer: r.one.transfers({
      from: r.storageReservations.transferId,
      to: r.transfers.id,
      optional: false,
    }),
  },
  uploadSessions: {
    transfer: r.one.transfers({
      from: r.uploadSessions.transferId,
      to: r.transfers.id,
      optional: false,
    }),
    parts: r.many.uploadParts({
      from: r.uploadSessions.id,
      to: r.uploadParts.sessionId,
    }),
  },
  uploadParts: {
    session: r.one.uploadSessions({
      from: r.uploadParts.sessionId,
      to: r.uploadSessions.id,
      optional: false,
    }),
  },
  jobs: {
    transfer: r.one.transfers({ from: r.jobs.transferId, to: r.transfers.id }),
  },
  syncGenerations: {
    device: r.one.devices({
      from: r.syncGenerations.deviceId,
      to: r.devices.id,
      optional: false,
    }),
    scans: r.many.syncScans({
      from: [r.syncGenerations.deviceId, r.syncGenerations.epoch],
      to: [r.syncScans.deviceId, r.syncScans.epoch],
    }),
    changes: r.many.fileChanges({
      from: [r.syncGenerations.deviceId, r.syncGenerations.epoch],
      to: [r.fileChanges.deviceId, r.fileChanges.epoch],
    }),
  },
  syncScans: {
    generation: r.one.syncGenerations({
      from: [r.syncScans.deviceId, r.syncScans.epoch],
      to: [r.syncGenerations.deviceId, r.syncGenerations.epoch],
      optional: false,
    }),
  },
  fileChanges: {
    generation: r.one.syncGenerations({
      from: [r.fileChanges.deviceId, r.fileChanges.epoch],
      to: [r.syncGenerations.deviceId, r.syncGenerations.epoch],
      optional: false,
    }),
    version: r.one.fileVersions({
      from: r.fileChanges.versionId,
      to: r.fileVersions.id,
    }),
    conflicts: r.many.syncConflicts({
      from: [
        r.fileChanges.deviceId,
        r.fileChanges.epoch,
        r.fileChanges.sequence,
      ],
      to: [
        r.syncConflicts.deviceId,
        r.syncConflicts.epoch,
        r.syncConflicts.sequence,
      ],
    }),
  },
  syncConflicts: {
    change: r.one.fileChanges({
      from: [
        r.syncConflicts.deviceId,
        r.syncConflicts.epoch,
        r.syncConflicts.sequence,
      ],
      to: [r.fileChanges.deviceId, r.fileChanges.epoch, r.fileChanges.sequence],
      optional: false,
    }),
    competingVersion: r.one.fileVersions({
      from: r.syncConflicts.competingVersionId,
      to: r.fileVersions.id,
    }),
  },
}));
