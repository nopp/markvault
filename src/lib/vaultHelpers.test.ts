import { describe, expect, it } from "vitest";
import {
  deriveRepoFolderName,
  joinVaultDestination,
  normalizeSyncInterval,
  resolveVaultSettings,
  sshKeyShortName,
} from "./vaultHelpers";
import type { VaultEntryInfo, VaultSettings } from "../types";

describe("vaultHelpers", () => {
  it("extracts short SSH key filename across POSIX and Windows paths", () => {
    expect(sshKeyShortName("/Users/pia/.ssh/id_ed25519_work")).toBe(
      "id_ed25519_work",
    );
    expect(sshKeyShortName("~/.ssh/id_ed25519_personal")).toBe(
      "id_ed25519_personal",
    );
    expect(sshKeyShortName("C:\\Users\\pia\\.ssh\\id_rsa_corp")).toBe(
      "id_rsa_corp",
    );
    expect(sshKeyShortName("  ")).toBeNull();
    expect(sshKeyShortName(null)).toBeNull();
  });

  it("derives clean folder names from SSH and HTTPS Git URLs", () => {
    expect(deriveRepoFolderName("git@github.com:org/work-notes.git")).toBe(
      "work-notes",
    );
    expect(deriveRepoFolderName("https://github.com/user/MyVault.git/")).toBe(
      "MyVault",
    );
    expect(deriveRepoFolderName("ssh://git@gitlab.com:2222/team/docs.git")).toBe(
      "docs",
    );
    expect(deriveRepoFolderName("")).toBe("");
  });

  it("joins parent folder and vault folder name cleanly", () => {
    expect(joinVaultDestination("/Users/pia/Notes/", "work-notes")).toBe(
      "/Users/pia/Notes/work-notes",
    );
    expect(joinVaultDestination("C:\\Users\\pia\\Notes\\", "work-notes")).toBe(
      "C:\\Users\\pia\\Notes\\work-notes",
    );
  });

  it("resolves per-vault sync settings with fallback to global defaults", () => {
    const defaults: VaultSettings = {
      autoSyncEnabled: false,
      autoSyncIntervalMinutes: 15,
      syncOnOpen: false,
    };

    const vault: VaultEntryInfo = {
      id: "v_1",
      name: "Work",
      path: "/Work",
      exists: true,
      isGitRepo: true,
      remoteUrl: "git@github.com:org/work.git",
      sshKeyPath: "~/.ssh/id_ed25519_work",
      sshKeyExists: true,
      autoSyncEnabled: true,
      autoSyncIntervalMinutes: 5,
      syncOnOpen: true,
      lastOpenedAt: null,
    };

    expect(resolveVaultSettings(vault, defaults)).toEqual({
      autoSyncEnabled: true,
      autoSyncIntervalMinutes: 5,
      syncOnOpen: true,
    });

    expect(
      resolveVaultSettings(
        {
          ...vault,
          autoSyncEnabled: null,
          autoSyncIntervalMinutes: null,
          syncOnOpen: null,
        },
        defaults,
      ),
    ).toEqual(defaults);
  });

  it("normalizes sync intervals to supported buckets", () => {
    expect(normalizeSyncInterval(5)).toBe(5);
    expect(normalizeSyncInterval(12)).toBe(15);
    expect(normalizeSyncInterval(40)).toBe(30);
    expect(normalizeSyncInterval(90)).toBe(60);
  });
});
