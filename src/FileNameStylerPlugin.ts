import { Plugin } from "obsidian";
import {
    FileNameStylerGlobalSettings,
    FileNameStylerProfileSettings,
} from "./types";
import { FileNameStylerSettingTab } from "./FileNameStylerSettingTab";
import { SettingsMigrator } from "./SettingsMigrator";

export class FileNameStylerPlugin extends Plugin {
    private static readonly REFRESH_DELAY_MS = 50;

    settings!: FileNameStylerGlobalSettings;
    observer!: MutationObserver;

    async onload() {
        await this.loadSettings();
        this.addSettingTab(new FileNameStylerSettingTab(this.app, this));
        this.registerAppEvents();

        // Wait for workspace to be ready before setting up observer
        this.app.workspace.onLayoutReady(() => {
            this.setupObserver();
            this.refreshAll();
        });
    }

    private registerAppEvents() {
        this.registerEvent(
            this.app.workspace.on("layout-change", () => {
                setTimeout(
                    () => this.refreshAll(),
                    FileNameStylerPlugin.REFRESH_DELAY_MS
                );
            })
        );
        this.registerEvent(
            this.app.vault.on("create", () => {
                setTimeout(
                    () => this.refreshAll(),
                    FileNameStylerPlugin.REFRESH_DELAY_MS
                );
            })
        );

        this.registerEvent(
            this.app.vault.on("rename", () => {
                setTimeout(
                    () => this.refreshAll(),
                    FileNameStylerPlugin.REFRESH_DELAY_MS
                );
            })
        );
    }

    private setupObserver() {
        this.observer = new MutationObserver((mutations) => {
            if (this.shouldRefreshFromMutations(mutations)) {
                setTimeout(
                    () => this.refreshAll(),
                    FileNameStylerPlugin.REFRESH_DELAY_MS
                );
            }
        });
    }

    private shouldRefreshFromMutations(mutations: MutationRecord[]): boolean {
        for (const mutation of mutations) {
            // Check for various types of changes that might affect file display
            if (mutation.target instanceof HTMLElement) {
                const target = mutation.target;

                // Original check
                if (target.closest(".nav-file-title")) {
                    return true;
                }

                // Check for broader file explorer changes
                if (
                    target.closest(".nav-folder") ||
                    target.closest(".nav-file")
                ) {
                    return true;
                }

                // Check for workspace changes that might affect file explorer
                if (target.closest(".workspace-leaf-content")) {
                    return true;
                }
            }

            // Check added nodes for file explorer elements
            if (mutation.type === "childList") {
                for (let i = 0; i < mutation.addedNodes.length; i++) {
                    const node = mutation.addedNodes[i];
                    if (node instanceof HTMLElement) {
                        if (
                            node.querySelector?.(".nav-file-title-content") ||
                            node.classList?.contains("nav-file-title-content")
                        ) {
                            return true;
                        }
                    }
                }
            }
        }

        return false;
    }

    refreshAll() {
        if (this.observer) this.observer.disconnect();

        this.restoreOriginalFileTitles();
        this.applyStylingToFileNames();

        this.setupObserver();
        this.observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["class", "data-path"],
        });
    }

    onunload() {
        this.observer.disconnect();
        this.restoreOriginalFileTitles();
    }

    async loadSettings() {
        const data = await this.loadData();
        const migrator = new SettingsMigrator();

        const { migrated, changed } = migrator.migrate({
            profiles: {},
            activeProfiles: [],
            ...data,
        });

        this.settings = migrated;

        if (changed) {
            await this.saveSettings();
        }
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }

    applyStylingToFileNames() {
        const fileTitles = document.querySelectorAll(".nav-file-title-content");

        fileTitles.forEach((el: Element) => {
            const htmlEl = el as HTMLElement;
            const parent = el.closest(".tree-item-self");
            const path = parent?.getAttribute("data-path") || "";
            const originalText =
                htmlEl.dataset.originalTitle || htmlEl.textContent || "";

            for (const profileName of this.settings.activeProfiles) {
                const profile = this.settings.profiles[profileName];
                if (!profile) continue;

                if (
                    profile.onlyEnabledFolders &&
                    !profile.enabledFolders?.some((folder) =>
                        path.startsWith(folder)
                    )
                ) {
                    continue;
                }

                let regex: RegExp | null = null;
                if (profile.idFormat === "custom" && profile.customIdRegex) {
                    try {
                        regex = new RegExp(profile.customIdRegex);
                    } catch (e) {
                        console.warn(
                            `Invalid custom regex in profile '${profileName}':`,
                            e
                        );
                        continue;
                    }
                } else if (profile.idFormat) {
                    regex = new RegExp(
                        `^(\\d{${profile.idFormat}})([-_ ]?)(.+)`
                    );
                }

                if (!regex) continue;

                const match = originalText.match(regex);
                if (!match) continue;

                this.applyIdHiding(htmlEl, match, originalText, profile);
                this.applyProfileStyling(htmlEl, profile);
                break;
            }
        });
    }

    applyIdHiding(
        el: HTMLElement,
        match: RegExpMatchArray,
        originalText: string,
        profile: Partial<FileNameStylerProfileSettings>
    ) {
        if (el.dataset.originalTitle) return;

        el.dataset.originalTitle = originalText;

        const mode = profile.idDisplayMode ?? "hide";

        if (mode === "hide") {
            el.textContent = match[3];
        } else if (mode === "show") {
            el.textContent = `${match[1]}${match[2]}${match[3]}`;
        } else if (mode === "end") {
            el.textContent = `${match[3]} ${match[1]}`;
        }
    }

    applyProfileStyling(
        el: HTMLElement,
        profile: Partial<FileNameStylerProfileSettings>
    ) {
        if (
            profile.showCustomPrefix &&
            profile.customPrefix &&
            !el.textContent?.startsWith(profile.customPrefix)
        ) {
            el.textContent = `${profile.customPrefix}${el.textContent}`;
        }

        if (
            profile.showCustomSuffix &&
            profile.customSuffix &&
            !el.textContent?.endsWith(profile.customSuffix)
        ) {
            el.textContent = `${el.textContent}${profile.customSuffix}`;
        }

        if (profile.enableCustomColor && profile.customColor) {
            el.style.color = profile.customColor;
        }

        if (profile.showCustomFileIcon && profile.customFileIcon) {
            el.style.setProperty("--file-icon", `"${profile.customFileIcon}"`);
        }
    }

    restoreOriginalFileTitles() {
        const fileTitles = document.querySelectorAll(".nav-file-title-content");

        fileTitles.forEach((el: Element) => {
            const htmlEl = el as HTMLElement;

            if (htmlEl.dataset.originalTitle) {
                htmlEl.textContent = htmlEl.dataset.originalTitle;
                delete htmlEl.dataset.originalTitle;
            }

            htmlEl.style.color = "";
            htmlEl.style.removeProperty("--file-icon");
        });
    }
}
