/**
 * @file scripts/views/styles.view.ts
 * Global Sovra CSS Stylesheet & Theme Tokens
 * Compatibility stub delegating to modular stylesheets in apps/sovra-app/src/styles/
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cssFilePath = path.resolve(__dirname, '../../apps/sovra-app/src/styles/sovra.css');
const distCssPath = path.resolve(__dirname, '../../apps/sovra-app/dist/sovra.css');

let cachedCss: string | null = null;

export function renderGlobalStyles(isCreatorModeActive: boolean = false): string {
  if (!cachedCss || process.env.NODE_ENV !== 'production') {
    if (fs.existsSync(cssFilePath)) {
      cachedCss = fs.readFileSync(cssFilePath, 'utf-8');
    } else if (fs.existsSync(distCssPath)) {
      cachedCss = fs.readFileSync(distCssPath, 'utf-8');
    } else {
      cachedCss = '/* sovra.css loading */';
    }
  }
  const osStyles = `
/* Sovereign OS Runtime Modes */
body.sovra-mode-home .app-layout { display: none !important; }
body.sovra-mode-home .app-top-header { display: none !important; }
body.sovra-mode-home .sovra-android-nav-bar { display: flex !important; }
body.sovra-mode-app .sovra-home-screen-view { display: none !important; }
body.sovra-mode-app .sovra-android-nav-bar { display: flex !important; }
body.sovra-mode-app .app-layout { display: flex !important; }

/* ========================================================
   SOVRA CREATOR STUDIO & LIVE COMMAND CENTER (YouTube Studio Parity)
   ======================================================== */
.studio-main-viewport {
  width: 100% !important;
  min-height: 100vh;
  box-sizing: border-box;
}

/* Studio Pro Full-Width Mode (YouTube Studio Parity) */
body.tab-active-studio .app-left-rail,
body.tab-active-studio .app-right-rail,
body.tab-active-studio #spatialCoPilotDrawer,
body.tab-active-studio #appStageFooter {
  display: none !important;
}

body.tab-active-studio #feed-view {
  display: none !important;
}

body.tab-active-studio .app-center-stage {
  max-width: 100% !important;
  width: 100% !important;
  flex: 1 1 100% !important;
  padding: 0 !important;
  margin: 0 !important;
}

body.tab-active-studio #studio-view {
  display: block !important;
  width: 100% !important;
  max-width: 100% !important;
}

/* Hide Android System Nav on Desktop */
@media (min-width: 769px) {
  .sovra-android-nav-bar,
  #sovraAndroidNavBar,
  nav[aria-label="Android System Navigation"] {
    display: none !important;
  }
}

/* ========================================================
   TABLET PORTRAIT & MEDIUM SCREENS (768px - 1023px) 64px PERSISTENT RAIL
   ======================================================== */
@media (min-width: 768px) and (max-width: 1023px) {
  .app-layout {
    display: flex !important;
    flex-direction: row !important;
    width: 100% !important;
  }
  .app-left-rail {
    display: flex !important;
    flex-direction: column !important;
    width: 64px !important;
    min-width: 64px !important;
    max-width: 64px !important;
    padding: 0.75rem 0.35rem !important;
    align-items: center !important;
    position: sticky !important;
    top: 58px !important;
    height: calc(100vh - 58px) !important;
    box-sizing: border-box !important;
    z-index: 100 !important;
    background: rgba(11, 15, 25, 0.95) !important;
    backdrop-filter: blur(20px) !important;
    -webkit-backdrop-filter: blur(20px) !important;
    border-right: 1px solid rgba(255, 255, 255, 0.08) !important;
  }
  .app-left-rail .rail-brand,
  .app-left-rail .rail-label,
  .app-left-rail .rail-badge,
  .app-left-rail .rail-user-profile > div:not(#railUserAvatar),
  .app-left-rail .rail-user-profile .rail-logout-quick-btn,
  .app-left-rail .rail-post-btn span {
    display: none !important;
  }
  .app-left-rail .rail-nav {
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    gap: 8px !important;
    width: 100% !important;
  }
  .app-left-rail .rail-nav-item {
    width: 48px !important;
    height: 48px !important;
    min-width: 48px !important;
    min-height: 48px !important;
    padding: 0 !important;
    justify-content: center !important;
    align-items: center !important;
    border-radius: 12px !important;
  }
  .app-left-rail .rail-icon {
    font-size: 1.35rem !important;
    margin: 0 !important;
  }
  .app-left-rail .rail-actions-group {
    width: 100% !important;
    display: flex !important;
    justify-content: center !important;
    align-items: center !important;
    margin: 0.5rem 0 !important;
  }
  .app-left-rail .rail-post-btn {
    width: 48px !important;
    height: 48px !important;
    min-width: 48px !important;
    min-height: 48px !important;
    padding: 0 !important;
    border-radius: 12px !important;
    justify-content: center !important;
    align-items: center !important;
  }
  .app-left-rail .rail-post-btn svg {
    margin: 0 !important;
    width: 20px !important;
    height: 20px !important;
  }
  .app-left-rail .rail-user-profile {
    width: 48px !important;
    height: 48px !important;
    padding: 0 !important;
    border-radius: 50% !important;
    justify-content: center !important;
    align-items: center !important;
  }
  .app-left-rail #railUserAvatar {
    width: 38px !important;
    height: 38px !important;
  }
  .app-right-rail,
  #spatialCoPilotDrawer {
    display: none !important;
  }
  .app-center-stage {
    flex: 1 1 auto !important;
    max-width: calc(100vw - 64px) !important;
    width: calc(100vw - 64px) !important;
    min-width: 0 !important;
    padding-left: 0.5rem !important;
    padding-right: 0.5rem !important;
  }
  .mobile-bottom-nav,
  .app-bottom-nav {
    display: none !important;
  }
}

/* ========================================================
   WCAG 2.5.5 / ANDROID MATERIAL 44×44PX TOUCH HITBOX POLISH
   ======================================================== */
.header-action-icon-btn,
#headerCreateBtn,
#headerChatBtn,
#headerNotificationBell,
#headerThemeToggleBtn {
  min-width: 44px !important;
  min-height: 44px !important;
  width: 44px !important;
  height: 44px !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  box-sizing: border-box !important;
}

@media (min-width: 861px) {
  #headerMobileSearchBtn,
  .header-menu-toggle-btn {
    display: none !important;
  }
}

/* Mobile Bottom Dock visible and cleanly stacked above Android System Bar */
@media (max-width: 860px) {
  #headerMobileSearchBtn {
    display: inline-flex !important;
    min-width: 40px !important;
    min-height: 40px !important;
    width: 40px !important;
    height: 40px !important;
    align-items: center !important;
    justify-content: center !important;
  }
  body.sovra-mode-app .mobile-bottom-nav,
  body.sovra-mode-app .app-bottom-nav {
    display: flex !important;
    bottom: 48px !important;
    z-index: 9998 !important;
  }
  body.sovra-mode-home .mobile-bottom-nav,
  body.sovra-mode-home .app-bottom-nav {
    display: none !important;
  }
}

/* Calls & Hybrid Mesh Dialer High-Contrast Theme Fix */
#calls-view,
#calls-view h1,
#calls-view h2,
#calls-view h3,
#calls-view h4,
#calls-view p,
#calls-view span,
#calls-view div {
  color: #f1f5f9;
}
#calls-view .dialpad-btn,
#calls-view .dialer-key {
  color: #f8fafc !important;
  background: rgba(255, 255, 255, 0.08) !important;
  border: 1px solid rgba(255, 255, 255, 0.15) !important;
}

#studioDashboardShell {
  width: 100%;
}

.studio-top-navbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  background: rgba(15, 23, 42, 0.95);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 14px;
  margin-bottom: 16px;
  gap: 12px;
  flex-wrap: wrap;
}

.studio-layout-shell {
  display: flex;
  gap: 20px;
  width: 100%;
  align-items: flex-start;
}

.studio-sidebar {
  width: 250px;
  min-width: 250px;
  background: rgba(15, 23, 42, 0.85);
  backdrop-filter: blur(16px);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 16px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}

.studio-sidebar-profile {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
  margin-bottom: 10px;
}

.studio-sidebar-nav-btn {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 14px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 10px;
  color: #94a3b8;
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s ease;
  text-align: left;
}

.studio-sidebar-nav-btn:hover {
  background: rgba(255, 255, 255, 0.06);
  color: #f8fafc;
  border-color: rgba(255, 255, 255, 0.08);
}

.studio-sidebar-nav-btn.active {
  background: linear-gradient(135deg, rgba(56, 189, 248, 0.16), rgba(99, 102, 241, 0.16));
  border-color: rgba(56, 189, 248, 0.4);
  color: #38bdf8;
  font-weight: 700;
  box-shadow: 0 2px 12px rgba(56, 189, 248, 0.15);
}

.studio-main-workspace {
  flex: 1;
  min-width: 0;
  background: rgba(15, 23, 42, 0.65);
  backdrop-filter: blur(16px);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 18px;
  padding: 24px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}

.studio-live-stage {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.studio-live-video-box {
  position: relative;
  width: 100%;
  aspect-ratio: 16/9;
  background: #020617;
  border-radius: 16px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
}

.sovra-global-live-hud {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 10001;
  background: linear-gradient(90deg, rgba(185, 28, 28, 0.98), rgba(153, 27, 27, 0.98));
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  color: #fff;
  border-bottom: 2px solid #ef4444;
  box-shadow: 0 4px 24px rgba(239, 68, 68, 0.5);
  padding: 8px 16px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  animation: sovraFadeIn 0.3s ease-out;
}

@keyframes sovraLivePulse {
  0% { transform: scale(0.95); opacity: 0.8; }
  100% { transform: scale(1.15); opacity: 1; }
}

@keyframes sovraFadeIn {
  from { opacity: 0; transform: translateY(-8px); }
  to { opacity: 1; transform: translateY(0); }
}

@media (max-width: 900px) {
  .studio-layout-shell {
    flex-direction: column;
  }
  .studio-sidebar {
    width: 100%;
    min-width: 100%;
  }
}

/* Installed PWA standalone on phones: remove simulated Android 3-button bar so real OS bar doesn't double up */
@media (display-mode: standalone) and (max-width: 767px) {
  body.sovra-mode-app .sovra-android-nav-bar,
  body.sovra-mode-app #sovraAndroidNavBar {
    display: none !important;
  }
  body.sovra-mode-app .mobile-bottom-nav,
  body.sovra-mode-app .app-bottom-nav {
    bottom: 0 !important;
    height: calc(58px + env(safe-area-inset-bottom, 0px)) !important;
    padding-bottom: env(safe-area-inset-bottom, 0px) !important;
  }
  body.sovra-mode-home .sovra-home-screen-view {
    bottom: 0 !important;
  }
}

/* Never show desktop side rails or top desktop nav on phones (<= 767px), even if nav-mode-top is stored */
@media (max-width: 767px) {
  .app-left-rail,
  .app-right-rail,
  .header-desktop-nav {
    display: none !important;
  }
}

/* Native Android APK WebView Shell (?shell=android): clean full-app UI with zero duplicate install/nav bars */
html.sovra-android-apk-shell #sovraAndroidNavBar,
html.sovra-android-apk-shell .sovra-android-nav-bar,
html.sovra-android-apk-shell #womApkDownloadChip,
html.sovra-android-apk-shell #womPwaInstallChip,
html.sovra-android-apk-shell #drawerApkDownloadItem,
html.sovra-android-apk-shell #drawerPwaInstallItem,
html.sovra-android-apk-shell #pwaInstallBanner {
  display: none !important;
}
html.sovra-android-apk-shell body.sovra-mode-app .mobile-bottom-nav,
html.sovra-android-apk-shell body.sovra-mode-app .app-bottom-nav {
  bottom: 0 !important;
  height: calc(58px + env(safe-area-inset-bottom, 0px)) !important;
  padding-bottom: env(safe-area-inset-bottom, 0px) !important;
}
html.sovra-android-apk-shell body.sovra-mode-home .sovra-home-screen-view {
  bottom: 0 !important;
}

/* Global Stacking Safety: keep wallpaper strictly behind app content so Vault/Watch/Feed cards never vanish */
#sovraWallpaperCanvas,
.sovra-wallpaper-canvas {
  z-index: -1 !important;
  pointer-events: none !important;
}
body.sovra-mode-app .app-layout,
body.sovra-mode-app .app-center-stage,
body.sovra-mode-app .main-content {
  position: relative !important;
  z-index: 1 !important;
}

/* Mobile PWA/WebView Safe-Area Top Header Inset & World-Standard Polish */
@media (max-width: 860px) {
  .app-top-header {
    padding-top: env(safe-area-inset-top, 0px) !important;
    height: calc(52px + env(safe-area-inset-top, 0px)) !important;
    box-sizing: border-box !important;
  }
  .chat-sidebar-header {
    padding-top: 8px !important;
    padding-bottom: 8px !important;
  }
  #vault-view,
  #me-view,
  #youtube-view,
  #chat-view,
  #feed-view {
    padding-top: 0.5rem !important;
  }
  .sovra-floating-toast-container {
    bottom: calc(74px + env(safe-area-inset-bottom, 0px)) !important;
  }
  .bottom-nav-item .bnav-icon {
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    line-height: 1 !important;
  }
  /* Compact Feed composer & stories so actual posts show above the fold */
  .composer-smart-toolbar {
    display: none !important;
  }
  .feed-composer-card,
  .composer-card {
    padding: 0.85rem !important;
    margin-bottom: 0.75rem !important;
  }
  .stories-bar .story-item,
  .story-item.create-story-card {
    height: 138px !important;
    min-height: 138px !important;
  }
  .algo-horizon-bar {
    padding: 6px 2px 4px !important;
    margin-bottom: 8px !important;
  }
  /* Clean compact Watch header & tabs without clipping Offline */
  .watch-hub-segmented-header {
    margin: 2px 0 10px !important;
  }
  .watch-hub-segmented-header .watch-seg-pill {
    padding: 6px 12px !important;
    font-size: 0.78rem !important;
  }
  /* Move Quiet Hours banner cleanly above bottom dock so it never covers tabs/buttons */
  .wellbeing-status-banner {
    top: auto !important;
    bottom: calc(66px + env(safe-area-inset-bottom, 0px)) !important;
    z-index: 80 !important;
  }
  /* Ensure Vault / Wallet header never feels squeezed */
  #vault-view > div:first-child {
    padding: 1rem !important;
  }
  #stageSovereignWalletCard {
    padding: 1rem !important;
  }
  /* Clean Chat top spacing */
  #chat-view .chat-sidebar-header {
    margin-top: 0 !important;
  }
  #chat-view .chat-inbox-segmented-control {
    margin-top: 4px !important;
  }
  /* Fix Watch channel avatar oval squeeze & standby play/text overlap */
  .yt-channel-avatar {
    width: 38px !important;
    min-width: 38px !important;
    height: 38px !important;
    min-height: 38px !important;
    flex-shrink: 0 !important;
  }
  .yt-channel-row {
    flex-wrap: wrap !important;
    gap: 8px !important;
  }
  #ytScreenWatermark {
    top: auto !important;
    bottom: 46px !important;
    left: 0 !important;
    right: 0 !important;
    transform: none !important;
    pointer-events: none !important;
  }
  #ytPlayerSkeleton .sovra-skeleton-telemetry-badge {
    display: none !important;
  }
  /* Keep Quiet Hours pill subtle and never collide with floating wallet toast */
  .wellbeing-status-banner {
    display: none !important;
  }
  .sovra-floating-toast-container {
    bottom: calc(74px + env(safe-area-inset-bottom, 0px)) !important;
  }

  /* =====================================================================
     WORLD-STANDARD MOBILE DECLUTTER (<= 860px)
     Spacious, calm, native-app density — desktop stays 100% full-featured
     ===================================================================== */

  /* 1. Top Header: SOVRA + 3 crisp actions (+, Bell, Search) — remove duplicates & badges */
  .sovra-brand-mesh-pill,
  #headerThemeToggleBtn,
  #headerChatBtn {
    display: none !important;
  }
  .header-right-zone {
    gap: 4px !important;
  }
  #headerCreateBtn,
  #headerNotificationBell,
  #headerMobileSearchBtn {
    width: 38px !important;
    height: 38px !important;
    min-width: 38px !important;
    min-height: 38px !important;
  }

  /* 2. Feed: compact stories + slim 1-line composer + hide verbose checklist wall */
  .stories-bar {
    gap: 8px !important;
    padding: 4px 0 8px !important;
    margin-bottom: 6px !important;
  }
  .stories-bar .story-item,
  .story-item.create-story-card {
    height: 104px !important;
    min-height: 104px !important;
    width: 82px !important;
    min-width: 82px !important;
    border-radius: 14px !important;
  }
  .feed-composer-card .composer-top-header,
  .composer-card .composer-top-header {
    display: none !important;
  }
  #dynamicPostCaption {
    min-height: 38px !important;
    max-height: 110px !important;
    padding: 9px 12px !important;
    font-size: 0.9rem !important;
    border-radius: 20px !important;
  }
  .composer-toolbar,
  .composer-actions-row,
  .composer-footer-row {
    gap: 6px !important;
    padding-top: 6px !important;
    margin-top: 6px !important;
  }
  .composer-tabs-row,
  .composer-format-tabs {
    display: none !important;
  }
  #firstTimeUserChecklist,
  #algorithmicTransparencyDial {
    display: none !important;
  }

  /* 3. Watch: strip technical clutter so video, title, actions & channel breathe */
  .yt-stream-badge,
  .yt-buffer-badge,
  #ytScreenWatermark,
  #ytVideoTags,
  #ytSeederHealthCapsule,
  .yt-telemetry-pill {
    display: none !important;
  }
  .yt-video-title {
    font-size: 1.05rem !important;
    line-height: 1.32 !important;
  }
  .yt-meta-card {
    gap: 0.65rem !important;
    padding: 0.85rem !important;
  }
  .yt-channel-row {
    flex-wrap: nowrap !important;
    align-items: center !important;
    justify-content: space-between !important;
    gap: 10px !important;
  }
  .yt-channel-left {
    flex: 1 1 auto !important;
    min-width: 0 !important;
  }
  .yt-channel-row .btn-subscribe {
    flex-shrink: 0 !important;
    padding: 7px 14px !important;
    font-size: 0.8rem !important;
  }

  /* 4. Chat: drop telemetry strip & excessive badge noise */
  #chatContactsSummaryBar {
    display: none !important;
  }
  #chat-view .chat-sidebar-header {
    padding: 8px 10px !important;
    gap: 6px !important;
  }
  #chat-view .chat-sidebar-header button {
    padding: 5px 8px !important;
    font-size: 0.72rem !important;
  }

  /* 5. Vault / Wallet: Phantom/Revolut-style compact mobile layout (cuts height >50%) */
  #vault-view > div:first-child {
    display: none !important;
  }
  #vault-view {
    padding: 0.5rem 0.65rem 1.25rem !important;
    gap: 0.75rem !important;
  }
  #stageSovereignWalletCard {
    padding: 1rem 0.9rem !important;
    border-radius: 18px !important;
  }
  #stageSovereignWalletCard .wallet-l1-network-banner {
    padding: 7px 10px !important;
    margin-bottom: 1rem !important;
    gap: 6px !important;
    font-size: 0.72rem !important;
  }
  #stageSovereignWalletCard .wallet-l1-network-banner > div:first-child span:nth-child(3),
  #stageSovereignWalletCard .wallet-l1-network-banner > div:first-child span:nth-child(4) {
    display: none !important;
  }
  #stageSovereignWalletCard .wallet-balance-row {
    flex-direction: column !important;
    align-items: center !important;
    text-align: center !important;
    gap: 6px !important;
    margin-bottom: 1rem !important;
  }
  #stageWalletBalanceSovDisplay {
    font-size: 2.35rem !important;
  }
  #stageWalletBalanceFiatDisplay {
    font-size: 1rem !important;
  }
  #stageSovereignWalletCard .wallet-peg-pill {
    font-size: 0.72rem !important;
    padding: 3px 10px !important;
    opacity: 0.85;
  }
  #stageSovereignWalletCard .wallet-metrics-grid {
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    gap: 8px !important;
    margin-bottom: 1rem !important;
  }
  #stageSovereignWalletCard .wallet-metric-box {
    padding: 10px !important;
  }
  #stageSovereignWalletCard .wallet-metric-value {
    font-size: 0.98rem !important;
  }
  #stageSovereignWalletCard .wallet-metric-subtext {
    display: none !important;
  }
  #stageSovereignWalletCard .wallet-action-hub {
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    gap: 8px !important;
    margin-bottom: 0.25rem !important;
  }
  #stageSovereignWalletCard .wallet-action-btn {
    min-width: 0 !important;
    width: 100% !important;
    padding: 9px 6px !important;
    font-size: 0.72rem !important;
    line-height: 1.15 !important;
    white-space: normal !important;
    text-align: center !important;
  }
}

/* World-Class Wallet Daily 4-Action Row + Collapsible More Tools (Desktop & Mobile) */
.wallet-daily-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.wallet-daily-btn {
  background: transparent;
  border: none;
  color: #e2e8f0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 6px 2px;
  cursor: pointer;
  font-size: 0.78rem;
  font-weight: 700;
}
.wallet-daily-btn .wd-circle {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #f8fafc;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.15s ease, background 0.15s ease;
}
.wallet-daily-btn.primary .wd-circle {
  background: #10b981;
  border-color: #34d399;
  color: #06281c;
}
.wallet-daily-btn:active .wd-circle {
  transform: scale(0.94);
}
.wallet-more-tools {
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.03);
  border-radius: 14px;
  padding: 10px 12px;
}
.wallet-more-tools > summary {
  cursor: pointer;
  font-size: 0.8rem;
  font-weight: 700;
  color: #94a3b8;
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.wallet-more-tools > summary::-webkit-details-marker {
  display: none;
}
.wallet-more-tools > summary::after {
  content: '▾';
  font-size: 0.85rem;
  color: #64748b;
}
.wallet-more-tools[open] > summary::after {
  content: '▴';
}

/* All-Features Menu Drawer Quick 2x3 Grid */
.drawer-quick-tile {
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 12px;
  padding: 10px 6px;
  color: #f1f5f9;
  font-size: 0.72rem;
  font-weight: 700;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  transition: background 0.15s ease;
}
.drawer-quick-tile:active {
  background: rgba(56, 189, 248, 0.15);
}
.drawer-quick-tile .dq-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #e2e8f0;
}

/* SOVRA Logo as Unified Hamburger Menu Trigger + Live Update Indicator */
#sovraCoreBtn {
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  position: relative;
}
#sovraCoreBtn .sovra-hamburger-cue {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #cbd5e1;
  opacity: 0.9;
}
#sovraBrandUpdateDot {
  display: none;
  position: absolute;
  top: -2px;
  right: -5px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #34d399;
  border: 2px solid #090d16;
  box-shadow: 0 0 8px rgba(52, 211, 153, 0.85);
}
#sovraBrandUpdateDot.active {
  display: block;
}

/* Watch Summary Collapsible Accordion (simple by default, expandable on tap) */
.yt-summary-collapse {
  background: rgba(168, 85, 247, 0.08);
  border: 1px solid rgba(168, 85, 247, 0.25);
  border-radius: 10px;
  padding: 8px 12px;
  margin-bottom: 0.75rem;
}
.yt-summary-collapse > summary {
  cursor: pointer;
  list-style: none;
  font-size: 0.78rem;
  font-weight: 700;
  color: #c084fc;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.yt-summary-collapse > summary::-webkit-details-marker {
  display: none;
}
.yt-summary-collapse > summary::after {
  content: '▾';
  font-size: 0.8rem;
  color: #a855f7;
}
.yt-summary-collapse[open] > summary::after {
  content: '▴';
}

/* In-App Update Card inside Menu Drawer */
.drawer-update-card {
  margin: 8px 14px 4px;
  padding: 11px 12px;
  border-radius: 13px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.1);
}
.drawer-update-card.has-update {
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.14), rgba(56, 189, 248, 0.1));
  border-color: rgba(52, 211, 153, 0.45);
}

@media (max-width: 860px) {
  .header-menu-toggle-btn {
    display: none !important;
  }
  #devMainMenuDrawer {
    width: min(330px, 88vw) !important;
    max-width: 88vw !important;
    padding-top: env(safe-area-inset-top, 0px) !important;
  }
  /* Mobile header: ONLY clean "SOVRA" wordmark acts as hamburger menu (no S icon, no separate ≡) */
  #sovraCoreBtn {
    gap: 0 !important;
    padding: 4px 8px 4px 2px !important;
    border-radius: 10px !important;
  }
  #sovraCoreBtn:active {
    background: rgba(255, 255, 255, 0.08) !important;
  }
  #sovraCoreBtn .sovra-brand-emblem-box,
  #sovraCoreBtn .sovra-hamburger-cue {
    display: none !important;
  }
  #sovraBrandUpdateDot {
    top: 1px !important;
    right: -1px !important;
  }
  /* Hide desktop footer & noisy banners on mobile */
  #appStageFooter {
    display: none !important;
  }
  #communityAnnouncementsBanner {
    padding: 8px 12px !important;
    gap: 2px !important;
  }
  #communityAnnouncementsBanner .badge,
  #commAnnouncementDate {
    display: none !important;
  }
  #commAnnouncementText {
    font-size: 0.78rem !important;
    display: -webkit-box !important;
    -webkit-line-clamp: 2 !important;
    -webkit-box-orient: vertical !important;
    overflow: hidden !important;
  }
  /* Make Feed composer ultra-compact like Meta/X */
  .feed-composer-card,
  .composer-card {
    padding: 0.65rem 0.75rem !important;
    margin-bottom: 0.55rem !important;
  }
  .stories-bar .story-item,
  .story-item.create-story-card {
    height: 92px !important;
    min-height: 92px !important;
    width: 74px !important;
    min-width: 74px !important;
  }
  /* Strip badge clutter inside Chat rows on mobile */
  #chat-view .bitchat-hop-badge,
  #chat-view .contact-top-row .badge,
  #chat-view .bitchat-section-title > span:nth-child(2),
  #chat-view .verified-shield-icon {
    display: none !important;
  }
  #ytPlayerSkeleton .sovra-skeleton-brand-label,
  #ytPlayerSkeleton > div:last-child {
    opacity: 0 !important;
    pointer-events: none !important;
  }
  /* Hide raw technical IPFS CID line clutter in Watch stats on mobile */
  #ytVideoStats .yt-cid-chip {
    display: none !important;
  }
  #stageSovereignWalletCard .wallet-metric-box {
    padding: 9px 10px !important;
    border-radius: 10px !important;
    min-height: 0 !important;
    height: auto !important;
    display: flex !important;
    flex-direction: column !important;
    justify-content: flex-start !important;
    gap: 4px !important;
  }
  #stageSovereignWalletCard .wallet-metric-label {
    font-size: 0.68rem !important;
    margin-bottom: 0 !important;
  }
  #stageSovereignWalletCard .wallet-metric-value {
    font-size: 0.96rem !important;
    line-height: 1.2 !important;
  }

  /* =====================================================================
     FULL 13-PAGE SMARTPHONE RESPONSIVE AUDIT FIXES (<= 860px)
     Instagram / YouTube / Phantom / WhatsApp mobile polish
     ===================================================================== */

  /* 6. Profile (#profile-view): Clean IG-style avatar, 4-button row & horizontal stats bar */
  #profile-view {
    padding: 0.5rem 0.65rem 1.5rem !important;
  }
  #profile-view .profile-header-card {
    border-radius: 18px !important;
    overflow: hidden !important;
  }
  #profile-view .profile-cover-banner {
    height: 92px !important;
    min-height: 92px !important;
  }
  #profile-view .profile-avatar-row {
    display: flex !important;
    flex-direction: row !important;
    align-items: flex-end !important;
    justify-content: space-between !important;
    gap: 10px !important;
    margin-top: -38px !important;
    padding: 0 14px !important;
    width: 100% !important;
    box-sizing: border-box !important;
    overflow: visible !important;
  }
  #profile-view .profile-avatar-wrapper {
    flex-shrink: 0 !important;
    align-self: flex-end !important;
  }
  #profile-view .profile-avatar-large {
    width: 76px !important;
    height: 76px !important;
    font-size: 1.85rem !important;
    border: 3.5px solid #080c16 !important;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55) !important;
  }
  #profile-view .profile-actions-wrap {
    width: auto !important;
    display: flex !important;
    justify-content: flex-end !important;
    align-items: center !important;
    flex: 1 1 auto !important;
    min-width: 0 !important;
    margin-top: 0 !important;
    padding: 0 0 6px 0 !important;
  }
  #profile-view .profile-actions-dock {
    display: flex !important;
    flex-wrap: nowrap !important;
    align-items: center !important;
    justify-content: flex-end !important;
    gap: 6px !important;
    width: auto !important;
    max-width: 100% !important;
    overflow: visible !important;
    padding: 0 !important;
  }
  /* Hide duplicate icons already inside ••• dropdown so row stays 4 crisp buttons */
  #btnBackupSovereignIdentity,
  #profileChannelsBtn,
  #profileSettingsBtn {
    display: none !important;
  }
  #profile-view .profile-actions-dock .profile-btn-labeled {
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    gap: 5px !important;
    height: 36px !important;
    width: auto !important;
    min-width: 0 !important;
    padding: 0 11px !important;
    border-radius: 10px !important;
    font-size: 0.78rem !important;
    font-weight: 600 !important;
    white-space: nowrap !important;
    flex: 0 0 auto !important;
  }
  #profile-view .profile-btn-label-extra {
    display: none !important;
  }
  #profile-view #profileOpenWalletBtn {
    width: 36px !important;
    padding: 0 !important;
  }
  #profile-view #profileOpenWalletBtn .profile-btn-label {
    display: none !important;
  }
  #profile-view #profileEditBtn {
    background: #2563eb !important;
    border: 1px solid #3b82f6 !important;
    color: #fff !important;
  }
  #profile-view #profileOpenWalletBtn,
  #profile-view #profileShareBtn,
  #profile-view #profileOverflowMenuBtn {
    background: rgba(255, 255, 255, 0.08) !important;
    border: 1px solid rgba(255, 255, 255, 0.14) !important;
    color: #f1f5f9 !important;
  }
  #profile-view .profile-actions-dock .profile-btn-icon-only {
    width: 36px !important;
    height: 36px !important;
    min-width: 36px !important;
    padding: 0 !important;
    border-radius: 10px !important;
    flex: 0 0 36px !important;
  }
  #profile-view .profile-overflow-wrap {
    flex: 0 0 auto !important;
    position: relative !important;
    padding: 0 !important;
    margin: 0 !important;
  }
  #profile-view #profileOverflowDropdown {
    right: 0 !important;
    left: auto !important;
    top: calc(100% + 6px) !important;
    z-index: 9999 !important;
  }
  #profile-view .profile-info-body {
    padding: 12px 16px 14px !important;
  }
  #profile-view .profile-hero-row {
    display: flex !important;
    flex-direction: column !important;
    align-items: flex-start !important;
    gap: 12px !important;
    width: 100% !important;
  }
  #profile-view .profile-identity-col {
    text-align: left !important;
    align-items: flex-start !important;
    width: 100% !important;
    flex: 0 0 auto !important;
    height: auto !important;
    min-height: 0 !important;
  }
  #profile-view .profile-name-row {
    justify-content: flex-start !important;
    flex-wrap: wrap !important;
    gap: 6px !important;
    width: 100% !important;
  }
  #profile-view #meProfileName {
    font-size: 1.32rem !important;
    text-align: left !important;
  }
  #profile-view #meProfileHandle {
    text-align: left !important;
  }
  #profile-view #meProfileDidChip {
    max-width: 100% !important;
    font-size: 0.7rem !important;
    padding: 4px 10px !important;
    align-self: flex-start !important;
    margin: 6px 0 0 0 !important;
  }
  #profile-view .profile-bio-card,
  #profile-view .profile-about-card,
  #profile-view #meProfileBio,
  #profile-view .profile-info-body > div:not(.profile-hero-row) {
    text-align: left !important;
  }
  #profile-view .profile-stats-col {
    width: 100% !important;
    flex: 0 0 auto !important;
    height: auto !important;
    min-height: 0 !important;
  }
  #profile-view .profile-stats-row {
    display: grid !important;
    grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
    grid-auto-rows: auto !important;
    gap: 6px !important;
    width: 100% !important;
    height: auto !important;
    flex: 0 0 auto !important;
  }
  #profile-view .profile-stat-box {
    min-height: 0 !important;
    height: auto !important;
    padding: 9px 4px !important;
    border-radius: 12px !important;
    display: flex !important;
    flex-direction: column-reverse !important;
    align-items: center !important;
    justify-content: center !important;
    gap: 2px !important;
    text-align: center !important;
  }
  #profile-view .profile-stat-box .stat-top-row {
    justify-content: center !important;
    margin: 0 !important;
  }
  #profile-view .profile-stat-box .stat-category-title {
    font-size: 0.66rem !important;
    color: #94a3b8 !important;
    white-space: nowrap !important;
  }
  #profile-view .profile-stat-box .stat-icon-wrap,
  #profile-view .profile-stat-box .stat-subtext {
    display: none !important;
  }
  #profile-view .profile-stat-box .stat-number {
    font-size: 1.05rem !important;
    line-height: 1.15 !important;
    margin: 0 !important;
  }

  /* 7. Friends & BLE Radar (#friends-view): Stack radar above full-width peer list */
  #friends-view {
    padding: 0.5rem 0.65rem 1.5rem !important;
  }
  #friends-view .ble-radar-grid {
    display: flex !important;
    flex-direction: column !important;
    align-items: stretch !important;
    gap: 12px !important;
  }
  #friends-view #bleRadarScope {
    width: 170px !important;
    height: 170px !important;
  }
  #friends-view #bleRadarSweepBeam {
    width: 85px !important;
    height: 85px !important;
  }
  #friends-view #bleRadarPlatformNotice,
  #friends-view #bleMeshOutboxBadge {
    display: none !important;
  }
  #friends-view #sovraBleMeshRadarCard {
    padding: 0.85rem !important;
    margin-bottom: 0 !important;
  }
  #friends-view .friends-container {
    gap: 12px !important;
    padding-bottom: 12px !important;
  }
  #friends-view .friends-search-hero {
    padding: 0.85rem !important;
    margin-bottom: 0 !important;
  }

  /* 8. Shorts / Reels (#reels-view): Remove overlapping top jargon & red banner */
  #reels-view .reels-header-pill {
    display: none !important;
  }
  #reels-view .reels-meta-badge,
  #reels-view #reelSummaryPillBtn,
  #reels-view [style*="PURE UDP QUIC"] {
    display: none !important;
  }

  /* 9. Explore / Search (#search-view): Crisp modern search bar + horizontal chips */
  #search-view {
    padding: 0.65rem 0.75rem 1.5rem !important;
  }
  #unifiedSearchPageInput {
    width: 100% !important;
    box-sizing: border-box !important;
    background: rgba(255, 255, 255, 0.06) !important;
    border: 1px solid rgba(255, 255, 255, 0.16) !important;
    border-radius: 14px !important;
    padding: 11px 14px !important;
    color: #f8fafc !important;
    font-size: 0.9rem !important;
    outline: none !important;
  }
  .search-cat-pill,
  .notif-pill,
  .dapp-cat-pill,
  .communities-tab-btn,
  .settings-nav-pill {
    white-space: nowrap !important;
    flex-shrink: 0 !important;
  }

  /* 10. Communities (#communities-view): Clean single-line filter row & badge */
  #communities-view .communities-tab-pills {
    width: 100% !important;
    max-width: 100% !important;
    overflow-x: auto !important;
    scrollbar-width: none !important;
    padding-bottom: 4px !important;
    box-sizing: border-box !important;
  }
  #communities-view button {
    white-space: nowrap !important;
    flex-shrink: 0 !important;
  }

  /* 11. Notifications (#notifications-view): Unified non-squished horizontal pills */
  #notifications-view {
    padding: 0.65rem 0.75rem 1.5rem !important;
  }
  #notifications-view .notif-filter-pills {
    scrollbar-width: none !important;
    flex-wrap: nowrap !important;
  }
  #notifications-view .notif-pill {
    padding: 6px 13px !important;
    border-radius: 999px !important;
    font-size: 0.78rem !important;
    font-weight: 700 !important;
    background: rgba(255, 255, 255, 0.06) !important;
    border: 1px solid rgba(255, 255, 255, 0.12) !important;
    color: #cbd5e1 !important;
  }
  #notifications-view .notif-pill.active {
    background: #0284c7 !important;
    border-color: #38bdf8 !important;
    color: #fff !important;
  }

  /* 12. Live (#live-view): Keep overlay badges cleanly on player, never over title */
  #live-view {
    padding: 0.5rem 0.65rem 1.5rem !important;
  }
  #live-view .live-stage-header {
    flex-direction: column !important;
    align-items: flex-start !important;
    gap: 8px !important;
    margin-bottom: 10px !important;
  }
  #live-view .live-overlay-badges span:nth-child(3) {
    display: none !important;
  }
  #live-view .live-chat-input-form {
    gap: 6px !important;
  }
  #live-view .live-chat-input {
    min-width: 0 !important;
    flex: 1 1 auto !important;
    padding: 8px 10px !important;
    font-size: 0.84rem !important;
  }

  /* 13. Studio (#studio-view): Stack 2-col onboarding inputs cleanly on phone */
  #studio-view .studio-form-2col {
    grid-template-columns: 1fr !important;
    gap: 0.75rem !important;
  }
  #hub-view > div > div:first-child {
    padding: 1rem !important;
  }
  #market-view button,
  #settings-view .settings-nav-btn,
  #settings-view .settings-tab-btn {
    white-space: nowrap !important;
    flex-shrink: 0 !important;
  }

  /* =====================================================================
     GLOBAL MOBILE GAP & DOUBLE BOTTOM-PADDING CLEANUP (<= 860px)
     ===================================================================== */
  #feed-view,
  #chat-view,
  #youtube-view,
  #vault-view,
  #profile-view,
  #friends-view,
  #hub-view,
  #studio-view,
  #search-view,
  #settings-view,
  #communities-view,
  #dapps-view,
  #market-view,
  #live-view,
  #calls-view,
  #notifications-view {
    padding-bottom: calc(80px + env(safe-area-inset-bottom, 0px)) !important;
  }
  #feedStreamContainer,
  .profile-container,
  #studio-view > div,
  #hub-view > div,
  #dapps-view > div,
  .sovra-settings-container,
  .sovra-communities-container,
  .sovra-search-container,
  .sovra-notifications-container {
    padding-bottom: 12px !important;
  }
  #feedStreamContainer {
    gap: 14px !important;
  }
  .insta-media-box.canvas-mode {
    padding-top: 22px !important;
    padding-bottom: 22px !important;
    min-height: 0 !important;
  }
  #studioChannelOnboardingCard {
    padding: 18px 14px !important;
  }
  #settings-view .settings-content-panel {
    padding: 16px 14px !important;
    min-height: 0 !important;
  }
  #notifications-view #notificationsFeedList > div {
    padding: 28px 16px !important;
  }
  #market-view [style*="padding: 32px"],
  #market-view [style*="padding: 2rem"] {
    padding: 20px 14px !important;
  }
  #friends-view .friend-card {
    padding: 10px 12px !important;
  }

  /* =====================================================================
     NATIVE FULL-BLEED EDGE-TO-EDGE MOBILE LAYOUT (<= 860px)
     Eliminates "screen inside a screen" nested bordered boxes everywhere.
     Matches Instagram / X / Phantom / YouTube native phone ergonomics.
     ===================================================================== */

  /* Remove outer app container side gutters & card frame on phones */
  .app-center-stage,
  .app-main-layout,
  main.main-content {
    padding-left: 0 !important;
    padding-right: 0 !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
    max-width: 100vw !important;
    width: 100% !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: transparent !important;
  }
  .app-top-header {
    background: #080c16 !important;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07) !important;
    box-shadow: none !important;
  }
  body.sovra-mode-app {
    background: #080c16 !important;
  }
  #sovraWallpaperCanvas {
    opacity: 0.25 !important;
  }

  /* Profile: Full-bleed banner + borderless identity + flat Bio hairline (zero box-in-box!) */
  #profile-view {
    padding: 0 0 calc(80px + env(safe-area-inset-bottom, 0px)) !important;
    background: #080c16 !important;
  }
  #profile-view .profile-container {
    gap: 0 !important;
    padding: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
  }
  #profile-view .profile-header-card {
    background: transparent !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    padding: 0 !important;
  }
  #profile-view .profile-cover-banner {
    border-radius: 0 !important;
    height: 104px !important;
    min-height: 104px !important;
  }
  #profile-view .profile-info-body {
    padding: 12px 16px 14px !important;
  }
  /* Fix PASSKE / Y: awkward 2-line wrap on real phones */
  #profile-view #meProfileDidChip {
    display: inline-flex !important;
    flex-wrap: nowrap !important;
    align-items: center !important;
    gap: 6px !important;
    max-width: calc(100vw - 32px) !important;
    white-space: nowrap !important;
    overflow: hidden !important;
    padding: 5px 12px !important;
  }
  #profile-view #meProfileDidChip .did-chip-prefix {
    white-space: nowrap !important;
    flex-shrink: 0 !important;
  }
  #profile-view #meProfileDid {
    overflow: hidden !important;
    text-overflow: ellipsis !important;
    white-space: nowrap !important;
    min-width: 0 !important;
  }
  #profile-view .profile-stats-row {
    background: transparent !important;
    border-top: 1px solid rgba(255, 255, 255, 0.08) !important;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
    border-radius: 0 !important;
    padding: 6px 0 !important;
  }
  #profile-view .profile-stat-box {
    background: transparent !important;
    border: none !important;
    box-shadow: none !important;
    border-radius: 0 !important;
    padding: 6px 4px !important;
  }
  #profile-view .profile-stat-box::before {
    display: none !important;
  }
  /* Flatten nested ABOUT & BIO inner card so it's native section, not box-in-box */
  #profile-view .profile-bio-card,
  #profile-view .profile-about-card,
  #profile-view .profile-info-body > div:not(.profile-hero-row) {
    background: transparent !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    padding: 12px 0 4px !important;
    margin: 0 !important;
  }
  #profile-view .profile-bio-card *,
  #profile-view .profile-info-body > div:not(.profile-hero-row) > div[style*="border: 1px"] {
    border-color: rgba(255, 255, 255, 0.09) !important;
    box-shadow: none !important;
  }

  /* Wallet: True Phantom/Cash App full-bleed canvas (zero outer card border!) */
  #vault-view {
    padding: 0 0 calc(80px + env(safe-area-inset-bottom, 0px)) !important;
    background: #080c16 !important;
  }
  #stageSovereignWalletCard {
    background: transparent !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    padding: 12px 16px 16px !important;
  }
  #stageSovereignWalletCard .wallet-l1-network-banner {
    background: rgba(255, 255, 255, 0.04) !important;
    border-color: rgba(255, 255, 255, 0.08) !important;
  }

  /* Feed: Full-width X/Instagram posts separated by clean hairlines */
  #feed-view {
    padding: 0 0 calc(80px + env(safe-area-inset-bottom, 0px)) !important;
  }
  #feedStreamContainer {
    gap: 0 !important;
    padding: 0 !important;
  }
  #feed-view .feed-composer-card,
  #feed-view .composer-card,
  #feed-view .insta-post-card,
  #feed-view #communityAnnouncementsBanner {
    border-left: none !important;
    border-right: none !important;
    border-top: none !important;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07) !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: transparent !important;
    margin: 0 !important;
    padding-left: 14px !important;
    padding-right: 14px !important;
  }
  #feed-view .algo-horizon-bar,
  #feed-view .stories-bar {
    padding-left: 12px !important;
    padding-right: 12px !important;
  }

  /* Watch: Full-width YouTube player edge-to-edge */
  #youtube-view {
    padding: 0 0 calc(80px + env(safe-area-inset-bottom, 0px)) !important;
  }
  #youtube-view .yt-meta-card,
  #youtube-view .yt-player-container,
  #youtube-view .yt-video-stage {
    border-left: none !important;
    border-right: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
  }
  #youtube-view .yt-meta-card {
    background: transparent !important;
    border-top: none !important;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07) !important;
    padding: 12px 14px !important;
  }

  /* Chat: Edge-to-edge WhatsApp list */
  #chat-view {
    padding: 0 0 calc(80px + env(safe-area-inset-bottom, 0px)) !important;
  }
  #chat-view .whatsapp-container,
  #chat-view .chat-sidebar {
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: transparent !important;
  }

  /* Secondary Pages: Drop outer page-level wrapper box border & radius */
  #friends-view #sovraBleMeshRadarCard,
  #friends-view .friends-search-hero,
  #studio-view #studioChannelOnboardingCard,
  #settings-view .settings-content-panel,
  #dapps-view > div > div:first-child,
  #market-view > div > div:first-child,
  #hub-view > div > div:first-child,
  #calls-view > div > div:first-child {
    border-left: none !important;
    border-right: none !important;
    border-top: none !important;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07) !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: transparent !important;
  }
  #friends-view,
  #hub-view,
  #studio-view,
  #settings-view,
  #dapps-view,
  #market-view,
  #communities-view,
  #search-view,
  #notifications-view,
  #calls-view,
  #live-view {
    padding-left: 0 !important;
    padding-right: 0 !important;
    background: #080c16 !important;
  }
  #hub-view > div,
  #dapps-view > div,
  #market-view > div,
  #studio-view > div,
  #calls-view > div,
  .sovra-settings-container,
  .sovra-communities-container,
  .sovra-search-container,
  .sovra-notifications-container {
    padding-left: 0 !important;
    padding-right: 0 !important;
  }
  .sovra-search-container > *,
  .sovra-notifications-container > *,
  .sovra-communities-container > *,
  .sovra-settings-container > *,
  #hub-view > div > *,
  #dapps-view > div > *,
  #market-view > div > * {
    padding-left: 14px !important;
    padding-right: 14px !important;
  }
  /* Crisp edge-to-edge mobile footer */
  .mobile-bottom-nav {
    border-radius: 0 !important;
    left: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    background: rgba(8, 12, 22, 0.96) !important;
    border-top: 1px solid rgba(255, 255, 255, 0.08) !important;
  }
}

/* Full-height unified drawer scrolling across all viewports (only 52px header stays fixed) */
#devMainMenuBackdrop {
  z-index: 100020 !important;
}
#devMainMenuDrawer {
  z-index: 100021 !important;
  height: 100dvh !important;
  max-height: 100dvh !important;
  overflow: hidden !important;
}
.drawer-scroll-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding-bottom: calc(22px + env(safe-area-inset-bottom, 0px));
  scrollbar-width: thin;
}
.drawer-update-card > div:first-child > div:first-child {
  flex: 1 1 auto;
  min-width: 0;
}
#drawerUpdateVersionMeta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* =====================================================================
   CLEAN FULL-SCREEN WHATSAPP / FACETIME-STYLE VOICE & VIDEO CALL UI
   ===================================================================== */
#e2eeCallModal.sovra-call-overlay,
#incomingCallModal.sovra-incoming-overlay {
  padding: 0 !important;
  background: rgba(5, 8, 16, 0.92) !important;
  backdrop-filter: blur(20px) !important;
  -webkit-backdrop-filter: blur(20px) !important;
  align-items: center !important;
  justify-content: center !important;
}
#e2eeCallModalCard.sovra-call-card {
  position: relative !important;
  width: 400px !important;
  max-width: 94vw !important;
  min-height: 540px !important;
  height: auto !important;
  padding: 0 !important;
  border-radius: 28px !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  background: radial-gradient(circle at 50% 18%, #17233a 0%, #0a101d 60%, #050811 100%) !important;
  box-shadow: 0 32px 90px rgba(0, 0, 0, 0.85) !important;
  overflow: hidden !important;
  display: flex !important;
  flex-direction: column !important;
  text-align: center !important;
  color: #f8fafc !important;
}
#e2eeCallModalCard.sovra-call-card.is-video-call {
  width: 92vw !important;
  max-width: 920px !important;
  height: min(82vh, 660px) !important;
  max-height: 88dvh !important;
  min-height: 460px !important;
  background: #000 !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  border-radius: 24px !important;
  box-shadow: 0 32px 90px rgba(0, 0, 0, 0.9) !important;
}
.sovra-call-audio-stage {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: max(22px, env(safe-area-inset-top, 0px)) 24px 118px;
  width: 100%;
  box-sizing: border-box;
}
.sovra-call-audio-top {
  width: 100%;
  display: flex;
  justify-content: center;
  margin-bottom: 12px;
}
.sovra-call-e2ee-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: rgba(248, 250, 252, 0.82);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.01em;
}
.sovra-call-audio-center {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
}
.sovra-call-avatar {
  width: 108px !important;
  height: 108px !important;
  font-size: 2.5rem !important;
  font-weight: 700 !important;
  background: linear-gradient(145deg, #2563eb, #0ea5e9) !important;
  color: #fff !important;
  margin: 0 auto 18px !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  border-radius: 50% !important;
  box-shadow: 0 12px 36px rgba(14, 165, 233, 0.28) !important;
}
.sovra-call-peer-name {
  font-size: 1.65rem;
  font-weight: 700;
  color: #fff;
  letter-spacing: -0.02em;
  max-width: 90%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sovra-call-status {
  font-size: 0.9rem;
  font-weight: 500;
  color: rgba(226, 232, 240, 0.78);
  margin-top: 6px;
}
.sovra-call-wave {
  justify-content: center;
  align-items: center;
  gap: 5px;
  height: 28px;
  margin: 18px 0 8px;
}
.sovra-call-wave .call-wave-bar {
  width: 4px;
  border-radius: 999px;
  background: #34d399;
  animation: callWave 0.75s infinite alternate ease-in-out;
}
.sovra-call-wave .call-wave-bar:nth-child(2) { animation-delay: 0.14s; height: 22px; }
.sovra-call-wave .call-wave-bar:nth-child(3) { animation-delay: 0.28s; height: 16px; background: #38bdf8; }
.sovra-call-wave .call-wave-bar:nth-child(4) { animation-delay: 0.08s; height: 26px; }
.sovra-call-wave .call-wave-bar:nth-child(5) { animation-delay: 0.22s; height: 14px; }
.sovra-call-switch-wrap {
  margin-top: 22px;
  display: flex;
  justify-content: center;
}
.sovra-call-glass-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 18px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  white-space: nowrap;
}
.sovra-call-quiet-links {
  margin-top: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.sovra-call-link-btn {
  background: none;
  border: none;
  padding: 4px 6px;
  color: rgba(148, 163, 184, 0.78);
  font-size: 0.74rem;
  font-weight: 500;
  cursor: pointer;
}
.sovra-call-link-sep {
  color: rgba(148, 163, 184, 0.45);
  font-size: 0.74rem;
}
.sovra-call-banner {
  margin: 14px 0 6px;
  padding: 12px 14px;
  border-radius: 14px;
  max-width: 310px;
  width: 100%;
  box-sizing: border-box;
  text-align: center;
}
.sovra-call-banner-warn {
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(245, 158, 11, 0.35);
}
.sovra-call-banner-err {
  background: rgba(239, 68, 68, 0.14);
  border: 1px solid rgba(239, 68, 68, 0.35);
}
.sovra-call-banner-title {
  font-size: 0.8rem;
  font-weight: 700;
  color: #fbbf24;
  margin-bottom: 4px;
}
.sovra-call-banner-desc {
  font-size: 0.74rem;
  color: #e2e8f0;
  line-height: 1.4;
  margin-bottom: 10px;
}
.sovra-call-banner-btn {
  display: inline-block;
  border: none;
  border-radius: 999px;
  padding: 7px 16px;
  background: #10b981;
  color: #fff;
  font-size: 0.78rem;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}
.sovra-call-banner-btn-sky {
  background: #38bdf8;
  color: #030712;
}

/* Video Call Stage */
.sovra-call-video-stage {
  position: relative;
  width: 100%;
  height: 100%;
  flex: 1 1 auto;
  overflow: hidden;
  background: #000;
  border-radius: 0;
}
.sovra-remote-video-wrap {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #050811;
  cursor: pointer;
}
.sovra-remote-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  z-index: 1;
}
.sovra-remote-fallback {
  display: flex;
  position: absolute;
  inset: 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at 50% 35%, #16233a 0%, #060a14 100%);
  z-index: 2;
  padding: 24px;
}
.sovra-call-cam-muted {
  margin-top: 10px;
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.75);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #e2e8f0;
  font-size: 0.76rem;
  font-weight: 500;
}
.sovra-call-scrim-top {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 132px;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.72) 0%, rgba(0, 0, 0, 0.3) 58%, transparent 100%);
  z-index: 10;
  pointer-events: none;
}
.sovra-call-scrim-bottom {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 160px;
  background: linear-gradient(0deg, rgba(0, 0, 0, 0.78) 0%, rgba(0, 0, 0, 0.34) 55%, transparent 100%);
  z-index: 10;
  pointer-events: none;
}
.sovra-call-hud-top {
  position: absolute;
  top: max(14px, env(safe-area-inset-top, 0px));
  left: 16px;
  right: 16px;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  z-index: 20;
  pointer-events: none;
}
.sovra-call-hud-identity {
  min-width: 0;
  flex: 1 1 auto;
  text-align: left;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.65);
}
.sovra-call-hud-name {
  font-size: 1.2rem;
  font-weight: 700;
  color: #fff;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sovra-call-hud-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 3px;
  font-size: 0.76rem;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.86);
  white-space: nowrap;
}
.sovra-call-live-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #22c55e;
  flex-shrink: 0;
}
.sovra-call-timer {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.sovra-call-hud-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  pointer-events: auto;
}
.sovra-call-top-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 13px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(15, 23, 42, 0.56);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #fff;
  font-size: 0.78rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.sovra-call-top-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(15, 23, 42, 0.56);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #fff;
  cursor: pointer;
}

/* Portrait Self-View PiP cleanly above single-row control bar */
#localVideoContainer.sovra-local-pip {
  position: absolute !important;
  bottom: calc(108px + env(safe-area-inset-bottom, 0px)) !important;
  right: 16px !important;
  width: 108px !important;
  height: 152px !important;
  border-radius: 16px !important;
  overflow: hidden !important;
  border: 1px solid rgba(255, 255, 255, 0.28) !important;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.55) !important;
  background: #0f172a !important;
  z-index: 22 !important;
  cursor: pointer;
}
.sovra-local-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transform: scaleX(-1);
  display: block;
}
.sovra-local-off {
  position: absolute;
  inset: 0;
  background: rgba(15, 23, 42, 0.92);
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  color: #cbd5e1;
  font-size: 0.72rem;
  font-weight: 600;
}
.sovra-pip-flip {
  display: none !important;
}

/* Single-Row Minimalist Translucent Bottom Control Bar */
#e2eeCallModalCard .call-controls-wrapper.sovra-call-dock {
  position: absolute !important;
  bottom: calc(22px + env(safe-area-inset-bottom, 0px)) !important;
  left: 50% !important;
  transform: translateX(-50%) !important;
  margin: 0 !important;
  padding: 8px 12px !important;
  display: flex !important;
  flex-wrap: nowrap !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 12px !important;
  width: auto !important;
  max-width: calc(100vw - 24px) !important;
  border-radius: 999px !important;
  background: rgba(15, 23, 42, 0.58) !important;
  backdrop-filter: blur(20px) !important;
  -webkit-backdrop-filter: blur(20px) !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.48) !important;
  z-index: 30 !important;
}
.sovra-call-btn {
  width: 50px !important;
  height: 50px !important;
  min-width: 50px !important;
  border-radius: 50% !important;
  border: none !important;
  background: rgba(255, 255, 255, 0.16) !important;
  color: #fff !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  padding: 0 !important;
  cursor: pointer !important;
  transition: transform 0.15s ease, background 0.18s ease, color 0.18s ease !important;
  flex-shrink: 0 !important;
}
.sovra-call-btn:active {
  transform: scale(0.92) !important;
}
.sovra-call-btn.is-active {
  background: #f8fafc !important;
  color: #0f172a !important;
}
.sovra-call-btn.is-muted,
.sovra-call-btn.is-off {
  background: #ffffff !important;
  color: #0f172a !important;
}
.sovra-call-btn.is-muted {
  background: #ef4444 !important;
  color: #fff !important;
}
.sovra-call-btn.sovra-call-btn-end {
  width: 54px !important;
  height: 54px !important;
  min-width: 54px !important;
  background: #ef4444 !important;
  color: #fff !important;
  box-shadow: 0 6px 18px rgba(239, 68, 68, 0.45) !important;
}
.sovra-call-mode-hidden {
  display: none !important;
}
#e2eeCallModalCard:not(.is-video-call) .sovra-call-video-only {
  display: none !important;
}

/* Incoming Call Modal */
.sovra-incoming-card {
  width: 380px !important;
  max-width: 94vw !important;
  min-height: 460px !important;
  padding: max(28px, env(safe-area-inset-top, 0px)) 24px max(36px, env(safe-area-inset-bottom, 0px)) !important;
  border-radius: 28px !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  background: radial-gradient(circle at 50% 20%, #102a2a 0%, #09121e 62%, #050811 100%) !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: center !important;
  justify-content: space-between !important;
  text-align: center !important;
  box-shadow: 0 32px 90px rgba(0, 0, 0, 0.85) !important;
}
.sovra-incoming-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  width: 100%;
}
.sovra-incoming-actions {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 56px;
  width: 100%;
}
.sovra-incoming-btn {
  width: 64px !important;
  height: 64px !important;
  border-radius: 50% !important;
  border: none !important;
  color: #fff !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  cursor: pointer !important;
}
.sovra-incoming-decline {
  background: #ef4444 !important;
  box-shadow: 0 8px 24px rgba(239, 68, 68, 0.45) !important;
}
.sovra-incoming-accept {
  background: #22c55e !important;
  box-shadow: 0 8px 24px rgba(34, 197, 94, 0.45) !important;
}

/* Mobile True Full-Screen Edge-to-Edge */
@media (max-width: 768px) {
  #e2eeCallModal.sovra-call-overlay,
  #incomingCallModal.sovra-incoming-overlay {
    position: fixed !important;
    inset: 0 !important;
    width: 100vw !important;
    max-width: 100vw !important;
    height: 100dvh !important;
    max-height: 100dvh !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #000 !important;
  }
  #e2eeCallModalCard.sovra-call-card,
  #e2eeCallModalCard.sovra-call-card.is-video-call,
  #incomingCallModal .sovra-incoming-card {
    width: 100% !important;
    max-width: 100% !important;
    height: 100% !important;
    max-height: 100% !important;
    min-height: 100% !important;
    border-radius: 0 !important;
    border: none !important;
    box-shadow: none !important;
    padding: 0 !important;
    animation: none !important;
    transform: none !important;
  }
  #incomingCallModal .sovra-incoming-card {
    padding: max(36px, env(safe-area-inset-top, 0px)) 24px max(48px, env(safe-area-inset-bottom, 0px)) !important;
  }
  #callVideoFullscreenBtn {
    display: none !important;
  }
  #localVideoContainer.sovra-local-pip {
    width: 96px !important;
    height: 136px !important;
    bottom: calc(108px + env(safe-area-inset-bottom, 0px)) !important;
    right: 14px !important;
    border-radius: 14px !important;
  }
  #e2eeCallModalCard .call-controls-wrapper.sovra-call-dock {
    bottom: calc(20px + env(safe-area-inset-bottom, 0px)) !important;
    padding: 8px 10px !important;
    gap: 10px !important;
  }
  .sovra-call-btn {
    width: 48px !important;
    height: 48px !important;
    min-width: 48px !important;
  }
  .sovra-call-btn.sovra-call-btn-end {
    width: 52px !important;
    height: 52px !important;
    min-width: 52px !important;
  }
  #inCallChatDrawer {
    max-width: 100vw !important;
    width: 100vw !important;
    padding-bottom: env(safe-area-inset-bottom, 0px) !important;
  }
}

/* =====================================================================
   INDUSTRY-STANDARD NOTIFICATIONS & MESSENGER SHEET (VIEWPORT-ANCHORED)
   ===================================================================== */
#headerSheetBackdrop {
  position: fixed;
  inset: 0;
  background: rgba(2, 6, 23, 0.55);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  z-index: 100009;
}
.sovra-header-sheet {
  position: fixed !important;
  top: calc(58px + env(safe-area-inset-top, 0px)) !important;
  right: 16px !important;
  left: auto !important;
  width: 380px !important;
  max-width: calc(100vw - 24px) !important;
  max-height: min(560px, calc(100dvh - 80px - env(safe-area-inset-top, 0px))) !important;
  background: rgba(13, 19, 32, 0.98) !important;
  backdrop-filter: blur(24px) !important;
  -webkit-backdrop-filter: blur(24px) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-radius: 18px !important;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72) !important;
  z-index: 100010 !important;
  overflow: hidden !important;
  color: #f8fafc !important;
  box-sizing: border-box !important;
}
.sovra-sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 15px 16px 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  flex-shrink: 0;
}
.sovra-sheet-title {
  font-size: 1.15rem;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: #f8fafc;
  white-space: nowrap;
}
.sovra-sheet-action {
  background: none;
  border: none;
  color: #38bdf8;
  font-size: 0.8rem;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.sovra-sheet-action:hover {
  background: rgba(56, 189, 248, 0.12);
}
.sovra-sheet-tabs {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px 8px;
  flex-shrink: 0;
}
.sovra-sheet-pill {
  background: rgba(255, 255, 255, 0.07);
  color: #cbd5e1;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 999px;
  padding: 6px 14px;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.sovra-sheet-pill.active {
  background: #2563eb;
  color: #fff;
  border-color: #3b82f6;
}
.sovra-sheet-search-wrap {
  padding: 10px 16px 6px;
  flex-shrink: 0;
}
.sovra-sheet-search {
  width: 100%;
  box-sizing: border-box;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 999px;
  padding: 9px 14px;
  color: #f8fafc;
  font-size: 0.86rem;
  outline: none;
}
.sovra-sheet-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
  padding: 6px 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sovra-sheet-empty {
  text-align: center;
  color: #94a3b8;
  font-size: 0.86rem;
  padding: 36px 20px;
}
.sovra-sheet-footer {
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  padding: 11px 16px;
  text-align: center;
  flex-shrink: 0;
}
.sovra-sheet-footer a {
  color: #38bdf8;
  text-decoration: none;
  font-weight: 600;
  font-size: 0.84rem;
}
.sovra-notif-card {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.06);
  cursor: pointer;
  transition: background 0.15s ease;
  width: 100%;
  box-sizing: border-box;
  text-align: left;
}
.sovra-notif-card.is-unread {
  background: rgba(37, 99, 235, 0.13);
  border-color: rgba(59, 130, 246, 0.28);
}
.sovra-notif-card:active {
  background: rgba(255, 255, 255, 0.09);
}
.sovra-notif-icon {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: rgba(56, 189, 248, 0.14);
  color: #38bdf8;
}
.sovra-notif-icon.is-call {
  background: rgba(34, 197, 94, 0.16);
  color: #4ade80;
}
.sovra-notif-icon.is-friend {
  background: rgba(168, 85, 247, 0.16);
  color: #c084fc;
}
.sovra-notif-icon.is-profile {
  background: rgba(14, 165, 233, 0.16);
  color: #38bdf8;
}
.sovra-notif-body-wrap {
  flex: 1 1 auto;
  min-width: 0;
}
.sovra-notif-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.sovra-notif-title {
  font-size: 0.88rem;
  font-weight: 700;
  color: #f8fafc;
  line-height: 1.3;
  word-break: break-word;
}
.sovra-notif-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #3b82f6;
  flex-shrink: 0;
  margin-top: 5px;
}
.sovra-notif-desc {
  font-size: 0.8rem;
  color: #cbd5e1;
  line-height: 1.38;
  margin-top: 3px;
  word-break: break-word;
}
.sovra-notif-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.sovra-notif-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 0.76rem;
  font-weight: 600;
  border: 1px solid rgba(56, 189, 248, 0.35);
  background: rgba(56, 189, 248, 0.14);
  color: #7dd3fc;
  cursor: pointer;
  white-space: nowrap;
}
.sovra-notif-btn.is-accept {
  background: #22c55e;
  border-color: #22c55e;
  color: #052e16;
}
.sovra-notif-btn.is-ignore {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.14);
  color: #e2e8f0;
}
.sovra-notif-time {
  font-size: 0.72rem;
  color: #94a3b8;
  margin-top: 6px;
}
@media (max-width: 768px) {
  .sovra-header-sheet {
    left: 10px !important;
    right: 10px !important;
    width: auto !important;
    max-width: calc(100vw - 20px) !important;
    top: calc(60px + env(safe-area-inset-top, 0px)) !important;
    max-height: min(74dvh, calc(100dvh - 130px)) !important;
    border-radius: 20px !important;
  }
}

/* Desktop polish for profile buttons beside avatar */
@media (min-width: 861px) {
  #profile-view .profile-avatar-row {
    display: flex !important;
    align-items: flex-end !important;
    justify-content: space-between !important;
    gap: 16px !important;
    padding: 0 24px !important;
    overflow: visible !important;
  }
  #profile-view .profile-actions-wrap {
    width: auto !important;
    flex: 0 0 auto !important;
    display: flex !important;
    justify-content: flex-end !important;
    align-items: center !important;
    margin-top: 0 !important;
    padding-bottom: 8px !important;
  }
  #profile-view .profile-actions-dock {
    display: flex !important;
    flex-wrap: nowrap !important;
    align-items: center !important;
    justify-content: flex-end !important;
    gap: 8px !important;
  }
  #btnBackupSovereignIdentity,
  #profileChannelsBtn,
  #profileSettingsBtn {
    display: none !important;
  }
  #profile-view .profile-overflow-wrap {
    flex: 0 0 auto !important;
    position: relative !important;
    padding: 0 !important;
    margin: 0 !important;
  }
  #profile-view .profile-actions-dock .profile-btn-icon-only {
    width: 38px !important;
    height: 38px !important;
    min-width: 38px !important;
    padding: 0 !important;
    border-radius: 10px !important;
    flex: 0 0 38px !important;
  }
  #profile-view .profile-actions-dock .profile-btn-labeled {
    display: inline-flex !important;
    align-items: center !important;
    gap: 7px !important;
    height: 38px !important;
    padding: 0 15px !important;
    border-radius: 10px !important;
    font-size: 0.84rem !important;
    font-weight: 600 !important;
    white-space: nowrap !important;
  }
  #profile-view #profileOverflowDropdown {
    right: 0 !important;
    left: auto !important;
    top: calc(100% + 6px) !important;
    z-index: 9999 !important;
  }
  #profile-view #profileEditBtn {
    background: #2563eb !important;
    border: 1px solid #3b82f6 !important;
    color: #fff !important;
  }
  #profile-view #profileOpenWalletBtn,
  #profile-view #profileShareBtn,
  #profile-view #profileOverflowMenuBtn {
    background: rgba(255, 255, 255, 0.08) !important;
    border: 1px solid rgba(255, 255, 255, 0.14) !important;
    color: #f1f5f9 !important;
  }
}

/* ===================================================================== */
/* Dedicated Peer Profile View (Facebook / Instagram Standard)            */
/* ===================================================================== */
#peer-profile-view {
  padding-bottom: 84px;
}
#peer-profile-view .peer-profile-top-bar {
  position: sticky;
  top: 0;
  z-index: 40;
  padding: 10px 6px;
  margin-bottom: 4px;
  background: rgba(8, 12, 22, 0.92);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
#peer-profile-view .peer-nav-back-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #f8fafc;
  font-size: 1.15rem;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}
#peer-profile-view .peer-nav-back-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}
#peer-profile-view .peer-header-card {
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 16px;
  overflow: hidden;
}
#peer-profile-view .peer-cover-banner {
  height: 120px;
  width: 100%;
}
#peer-profile-view .peer-avatar-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-top: -42px;
  padding: 0 20px;
}
#peer-profile-view .peer-avatar-large {
  width: 88px;
  height: 88px;
  border-radius: 50%;
  flex-shrink: 0;
}
#peer-profile-view .peer-info-body {
  padding: 12px 20px 18px;
}
#peer-profile-view .peer-name-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
#peer-profile-view .peer-display-name {
  font-size: 1.35rem;
  font-weight: 800;
  color: #f8fafc;
}
#peer-profile-view .peer-handle {
  font-size: 0.85rem;
  color: #94a3b8;
  margin-top: 2px;
}
#peer-profile-view .peer-did-badge {
  margin: 8px 0 0 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
#peer-profile-view .peer-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 38px;
  padding: 0 15px;
  border-radius: 10px;
  font-size: 0.84rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
#peer-profile-view .peer-actions-desktop {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 6px;
}
#peer-profile-view .peer-actions-mobile {
  display: none;
}
#peer-profile-view .peer-stats-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
#peer-profile-view .peer-stats-row .profile-stat-box {
  padding: 10px 6px;
  text-align: center;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.06);
}
#peer-profile-view .peer-stats-row .stat-number {
  font-size: 1.12rem;
  font-weight: 800;
  line-height: 1.2;
}
#peer-profile-view .peer-stats-row .stat-category-title {
  font-size: 0.72rem;
  color: #94a3b8;
  margin-top: 2px;
}
#peer-profile-view .peer-profile-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0;
  margin-top: 14px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
#peer-profile-view .peer-tab-btn {
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  color: #94a3b8;
  font-size: 0.9rem;
  font-weight: 700;
  padding: 11px 8px;
  cursor: pointer;
  transition: color 0.15s ease, border-color 0.15s ease;
}
#peer-profile-view .peer-tab-btn.active {
  color: #f8fafc;
  border-bottom-color: #3b82f6;
}
#peer-profile-view .peer-photos-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3px;
  border-radius: 12px;
  overflow: hidden;
}
#peer-profile-view .peer-photo-tile {
  aspect-ratio: 1 / 1;
  border: none;
  padding: 0;
  background: #0f172a;
  cursor: pointer;
  overflow: hidden;
}
#peer-profile-view .peer-photo-tile img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
@media (max-width: 860px) {
  #peer-profile-view .peer-cover-banner {
    height: 92px !important;
  }
  #peer-profile-view .peer-avatar-row {
    display: flex !important;
    flex-direction: row !important;
    align-items: flex-end !important;
    justify-content: flex-start !important;
    padding: 0 14px !important;
    margin-top: -38px !important;
    text-align: left !important;
  }
  #peer-profile-view .peer-avatar-large {
    width: 78px !important;
    height: 78px !important;
  }
  #peer-profile-view .peer-info-body {
    padding: 10px 14px 14px !important;
    text-align: left !important;
  }
  #peer-profile-view .peer-name-row {
    justify-content: flex-start !important;
    text-align: left !important;
  }
  #peer-profile-view .peer-handle,
  #peer-profile-view .profile-bio-text {
    text-align: left !important;
  }
  #peer-profile-view .peer-did-badge {
    margin: 8px 0 0 0 !important;
    align-self: flex-start !important;
  }
  #peer-profile-view .peer-actions-desktop {
    display: none !important;
  }
  #peer-profile-view .peer-actions-mobile {
    display: flex !important;
    align-items: center !important;
    gap: 8px !important;
    margin-top: 12px !important;
    width: 100% !important;
  }
  #peer-profile-view .peer-actions-mobile .peer-action-btn {
    flex: 1 1 0% !important;
    padding: 0 10px !important;
    height: 38px !important;
    font-size: 0.82rem !important;
    min-width: 0 !important;
  }
  #peer-profile-view .peer-stats-row .stat-category-title {
    font-size: 0.7rem !important;
    white-space: nowrap !important;
  }
}

/* ===================================================================== */
/* Universal Search Bar Design (Mobile & Desktop — Zero Double Focus Box) */
/* ===================================================================== */
#headerMobileSearchBtn {
  background: transparent !important;
  border: none !important;
  color: #f1f5f9 !important;
  border-radius: 50% !important;
  padding: 0 !important;
  margin: 0 !important;
  box-shadow: none !important;
  transition: background 0.15s ease, color 0.15s ease !important;
}
#headerMobileSearchBtn:hover,
#headerMobileSearchBtn:active {
  background: rgba(255, 255, 255, 0.1) !important;
  color: #ffffff !important;
}
.header-search-bar {
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  height: 40px !important;
  padding: 0 12px 0 14px !important;
  border-radius: 999px !important;
  background: rgba(30, 41, 59, 0.65) !important;
  border: 1px solid rgba(255, 255, 255, 0.1) !important;
  box-shadow: none !important;
  transition: border-color 0.16s ease, background 0.16s ease, box-shadow 0.16s ease !important;
}
.header-search-bar:focus-within {
  background: rgba(30, 41, 59, 0.92) !important;
  border-color: rgba(56, 189, 248, 0.5) !important;
  box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.12) !important;
}
.header-search-icon,
.sovra-search-pill-icon {
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  color: #94a3b8 !important;
  flex-shrink: 0 !important;
  pointer-events: none !important;
  line-height: 0 !important;
}
.header-search-bar:focus-within .header-search-icon,
.sovra-mobile-search-pill:focus-within .sovra-search-pill-icon {
  color: #e2e8f0 !important;
}
.header-search-input,
.header-search-input:focus,
.header-search-input:focus-visible,
#mobileSearchInput,
#mobileSearchInput:focus,
#mobileSearchInput:focus-visible,
.sovra-mobile-search-input,
.sovra-mobile-search-input:focus,
.sovra-mobile-search-input:focus-visible {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  width: 100% !important;
  background: transparent !important;
  border: none !important;
  outline: none !important;
  outline-offset: 0 !important;
  box-shadow: none !important;
  -webkit-appearance: none !important;
  appearance: none !important;
  color: #f8fafc !important;
  font-size: 0.92rem !important;
  padding: 0 !important;
  margin: 0 !important;
  height: 100% !important;
}
.header-search-input::placeholder,
#mobileSearchInput::placeholder {
  color: #94a3b8 !important;
  opacity: 1 !important;
}
#mobileSearchInput::-webkit-search-cancel-button,
#mobileSearchInput::-webkit-search-decoration {
  -webkit-appearance: none !important;
  display: none !important;
}
.sovra-search-clear-btn {
  width: 24px !important;
  height: 24px !important;
  min-width: 24px !important;
  border-radius: 50% !important;
  border: none !important;
  outline: none !important;
  background: rgba(255, 255, 255, 0.14) !important;
  color: #e2e8f0 !important;
  display: inline-flex;
  align-items: center !important;
  justify-content: center !important;
  padding: 0 !important;
  margin: 0 !important;
  cursor: pointer !important;
  flex-shrink: 0 !important;
}
.sovra-search-clear-btn:hover {
  background: rgba(255, 255, 255, 0.24) !important;
}
.sovra-mobile-search-overlay {
  position: sticky !important;
  top: 54px !important;
  z-index: 999 !important;
  padding: 8px 12px 10px !important;
  background: rgba(9, 13, 22, 0.98) !important;
  backdrop-filter: blur(20px) !important;
  -webkit-backdrop-filter: blur(20px) !important;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.45) !important;
}
.sovra-mobile-search-row {
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  width: 100% !important;
}
.sovra-mobile-search-back {
  width: 36px !important;
  height: 36px !important;
  min-width: 36px !important;
  border-radius: 50% !important;
  border: none !important;
  background: transparent !important;
  color: #e2e8f0 !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  padding: 0 !important;
  cursor: pointer !important;
  flex-shrink: 0 !important;
}
.sovra-mobile-search-back:hover,
.sovra-mobile-search-back:active {
  background: rgba(255, 255, 255, 0.1) !important;
}
.sovra-mobile-search-pill {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  height: 40px !important;
  padding: 0 10px 0 14px !important;
  border-radius: 999px !important;
  background: rgba(30, 41, 59, 0.78) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  transition: border-color 0.16s ease, background 0.16s ease, box-shadow 0.16s ease !important;
}
.sovra-mobile-search-pill:focus-within {
  background: rgba(30, 41, 59, 0.96) !important;
  border-color: rgba(56, 189, 248, 0.5) !important;
  box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.12) !important;
}
.sovra-mobile-search-dropdown {
  max-height: 340px !important;
  overflow-y: auto !important;
  margin-top: 8px !important;
  border-radius: 14px !important;
  background: rgba(15, 23, 42, 0.98) !important;
  border: 1px solid rgba(255, 255, 255, 0.08) !important;
  padding: 6px !important;
}
`;
  if (isCreatorModeActive) {
    return cachedCss + osStyles + '\nbody.creator-mode-active .creator-banner { display: block !important; }\n';
  }
  return cachedCss + osStyles;
}
