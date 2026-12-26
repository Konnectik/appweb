"use client"

import { MobileShell } from "@/components/mobile-shell"
import { BottomNavigation } from "@/components/bottom-navigation"
import { TopHeader } from "@/components/top-header"
import { SideMenu } from "@/components/side-menu"
import { MapScreen } from "@/components/screens/map-screen"
import { SessionsScreen } from "@/components/screens/sessions-screen"
import { WalletScreen } from "@/components/screens/wallet-screen"
import { NotificationsScreen } from "@/components/screens/notifications-screen"
import { RewardsScreen } from "@/components/screens/rewards-screen"
import { LoginScreen } from "@/components/screens/login-screen"
import { RegisterScreen } from "@/components/screens/register-screen"
import { ProfileSettingsScreen } from "@/components/screens/profile-settings-screen"
import { SettingsScreen } from "@/components/screens/settings-screen"
import { SplashScreen } from "@/components/screens/splash-screen"
import { BundlesScreen } from "@/components/screens/bundles-screen"
import { UsageScreen } from "@/components/screens/usage-screen"
import { GiftCardsScreen } from "@/components/screens/gift-cards-screen"
import { CompleteProfileScreen } from "@/components/screens/complete-profile-screen"
import { HelpScreen } from "@/components/screens/help-screen"
import { APDetailSheet } from "@/components/ap-detail-sheet"
import { RechargeSheet } from "@/components/recharge-sheet"
import { RechargeProgressModal } from "@/components/recharge-progress-modal"
import { PurchaseConfirmSheet } from "@/components/purchase-confirm-sheet"
import { useAppState } from "@/hooks/use-app-state"
import { isSegmentRunning } from "@/lib/session-time"
import { supabase } from "@/lib/supabase/client"
import { toast } from "sonner"

export default function KonnectikApp() {
  const state = useAppState()
  // A usage-metered session that is not logged in to the Wi-Fi is paused: its
  // time is not running and it is resumed like a bundle, not shown as connected.
  const sessionPaused = state.activeSegment ? !isSegmentRunning(state.activeSegment) : false

  // Auth loading splash
  if (state.authLoading) {
    return <SplashScreen />
  }

  // Auth screens
  if (!state.isAuthenticated) {
    if (state.authScreen === "login") {
      return (
        <MobileShell>
          <LoginScreen
            onLogin={(email, password) => state.login(email, password)}
            onGoogleLogin={() => state.loginWithGoogle()}
            onRegister={() => state.setAuthScreen("register")}
            onForgotPassword={async (email) => {
              if (!email.trim()) {
                toast.error("Saisissez d’abord votre adresse email.")
                return
              }
              const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
                redirectTo: `${window.location.origin}/`,
              })
              if (error) toast.error("Échec de la demande", { description: error.message })
              else toast.success("Email de réinitialisation envoyé.")
            }}
            busy={state.authBusy}
            error={state.authError}
          />
        </MobileShell>
      )
    }
    return (
      <MobileShell>
        <RegisterScreen
          onRegister={(data) => state.register(data)}
          onGoogleRegister={() => state.loginWithGoogle()}
          onLogin={() => state.setAuthScreen("login")}
          onBack={() => state.setAuthScreen("login")}
          busy={state.authBusy}
          error={state.authError}
        />
      </MobileShell>
    )
  }

  // Force completion of profile for OAuth (Google) or any user missing required fields
  if (!state.profileComplete) {
    return (
      <MobileShell>
        <CompleteProfileScreen onDone={() => state.setCurrentScreen("main")} />
      </MobileShell>
    )
  }

  // Notifications screen
  if (state.currentScreen === "notifications") {
    return (
      <MobileShell>
        <NotificationsScreen
          notifications={state.notifications}
          onBack={() => state.setCurrentScreen("main")}
          onNotificationClick={(n) => {
            state.markNotificationRead(n.id)
          }}
          onMarkAllRead={() => state.markAllNotificationsRead()}
        />
      </MobileShell>
    )
  }

  // Profile settings
  if (state.currentScreen === "profile") {
    return (
      <MobileShell>
        <ProfileSettingsScreen onBack={() => state.setCurrentScreen("main")} />
      </MobileShell>
    )
  }

  // Bundles screen (full screen — opened from map "Accéder à la K-zone")
  if (state.currentScreen === "bundles" && state.selectedAP) {
    return (
      <MobileShell>
        <BundlesScreen
          ap={state.selectedAP}
          plans={state.plans.filter((p) => p.is_active)}
          walletBalance={state.user?.wallet_balance_xaf || 0}
          hasResumableBundle={!!state.activeBundle && state.remainingMinutes > 0 && (!state.activeSegment || sessionPaused)}
          resumableMinutes={state.remainingMinutes}
          isEligibleForTrial={!state.user?.first_trial_used_at}
          isConnected={state.activeSegment?.ap_id === state.selectedAP.id && !sessionPaused}
          onBack={() => {
            state.setSelectedAP(null)
            state.setCurrentScreen("main")
          }}
          onBuyBundle={(plan) => {
            state.setSelectedPlan(plan)
            state.setShowBundlePurchaseConfirm(true)
          }}
          onResume={() => {
            if (state.selectedAP) state.resumeSession(state.selectedAP)
          }}
          onAddFunds={() => state.setShowRechargeSheet(true)}
        />
        {/* Purchase Confirm Sheet — needs to be available from here too */}
        {state.showBundlePurchaseConfirm && state.selectedPlan && state.selectedAP && (
          <PurchaseConfirmSheet
            plan={state.selectedPlan}
            ap={state.selectedAP}
            walletBalance={state.user?.wallet_balance_xaf || 0}
            onClose={() => {
              state.setShowBundlePurchaseConfirm(false)
              state.setSelectedPlan(null)
            }}
            onConfirm={() => {
              if (state.selectedPlan && state.selectedAP) {
                state.purchaseBundle(state.selectedPlan, state.selectedAP)
              }
            }}
          />
        )}
        {state.showRechargeSheet && (
          <RechargeSheet
            onClose={state.closeRechargeSheet}
            onRecharge={state.rechargeWallet}
            userPhone={state.rechargeDraft?.phone ?? state.user?.phone ?? ""}
            initialAmount={state.rechargeDraft?.amountXaf}
            initialProvider={state.rechargeDraft?.method}
          />
        )}
        <RechargeProgressModal
          open={!!state.pendingRecharge}
          status={state.pendingRecharge?.status ?? "initiating"}
          amountXaf={state.pendingRecharge?.amountXaf ?? 0}
          method={state.pendingRecharge?.method ?? "mtn"}
          startedAt={state.pendingRecharge?.startedAt ?? null}
          onClose={state.closePendingRecharge}
          onRetry={state.retryPendingRecharge}
        />
      </MobileShell>
    )
  }

  // Usage (active session full screen)
  if (state.currentScreen === "usage") {
    return (
      <MobileShell>
        <UsageScreen
          activeSegment={state.activeSegment}
          remainingMinutes={state.remainingMinutes}
          sessionTimer={state.sessionTimer}
          onBack={() => state.setCurrentScreen("main")}
          onDisconnect={(id) => state.endSession(id)}
        />
      </MobileShell>
    )
  }

  // Gift cards
  if (state.currentScreen === "gifts") {
    return (
      <MobileShell>
        <GiftCardsScreen onBack={() => state.setCurrentScreen("main")} />
      </MobileShell>
    )
  }

  // App settings
  if (state.currentScreen === "settings") {
    return (
      <MobileShell>
        <SettingsScreen
          onBack={() => state.setCurrentScreen("main")}
          onLogout={() => {
            state.logout()
            state.setCurrentScreen("main")
          }}
        />
      </MobileShell>
    )
  }

  if (state.currentScreen === "help") {
    return (
      <MobileShell>
        <HelpScreen onBack={() => state.setCurrentScreen("main")} />
      </MobileShell>
    )
  }

  // Rewards screen
  if (state.currentScreen === "rewards") {
    return (
      <MobileShell>
        <RewardsScreen
          onBack={() => state.setCurrentScreen("main")}
          referralCode={state.user?.referral_code || ""}
          friendsSignedUp={state.referralStats.friends_signed_up}
          friendsPurchased={state.referralStats.friends_purchased}
          giftMinutes={state.referralStats.gift_minutes_remaining}
          onShare={() => {
            const text = `Rejoins Konnectik avec mon code ${state.user?.referral_code || ""}`
            window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer")
          }}
          onCopyCode={async () => {
            const code = state.user?.referral_code || ""
            if (!code) return toast.error("Aucun code de parrainage disponible.")
            await navigator.clipboard.writeText(code)
            toast.success("Code copié.")
          }}
        />
      </MobileShell>
    )
  }

  // Main app
  return (
    <MobileShell>
      {/* Header */}
      <TopHeader
        onMenuClick={() => state.setMenuOpen(true)}
        onNotificationsClick={() => state.setCurrentScreen("notifications")}
        unreadCount={state.unreadNotifications}
        transparent={state.activeTab === "map"}
      />

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden relative">
        {state.activeTab === "map" && (
          <MapScreen
            accessPoints={state.accessPoints}
            onAPSelect={state.setSelectedAP}
            onAPAccess={(ap) => {
              state.setSelectedAP(ap)
              state.setCurrentScreen("bundles")
            }}
            hasResumableBundle={!!state.activeBundle && state.remainingMinutes > 0 && (!state.activeSegment || sessionPaused)}
            resumableBundleMinutes={state.remainingMinutes}
            activeAPId={state.activeSegment?.ap_id}
            selectedAPId={state.selectedAP?.id}
            onMapInteraction={() => state.setSelectedAP(null)}
          />
        )}

        {state.activeTab === "sessions" && (
          <div className="flex-1 flex flex-col overflow-hidden">
            {state.activeSegment && (
              <button
                type="button"
                onClick={() => state.setCurrentScreen("usage")}
                className="mx-4 mt-3 mb-1 p-3 rounded-xl bg-primary text-primary-foreground flex items-center justify-between shadow-md hover:shadow-lg transition-shadow active:scale-[0.98]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`w-2 h-2 rounded-full bg-white shrink-0 ${sessionPaused ? "opacity-60" : "animate-pulse"}`} />
                  <div className="text-left min-w-0">
                    <p className="text-xs opacity-90">{sessionPaused ? "Session en pause" : "Session active"}</p>
                    <p className="text-sm font-semibold truncate">{state.activeSegment.ap_name || "K-Zone"}</p>
                  </div>
                </div>
                <span className="text-xs font-medium bg-white/20 px-3 py-1.5 rounded-full shrink-0">Voir live →</span>
              </button>
            )}
            <SessionsScreen
              bundles={state.bundles}
              segments={state.segments}
              activeSegment={state.activeSegment}
              sessionTimer={state.sessionTimer}
              onDisconnect={(segmentId) => state.endSession(segmentId)}
              onBuyBundle={() => state.setActiveTab("map")}
            />
          </div>
        )}

        {state.activeTab === "wallet" && (
          <WalletScreen
            balance={state.user?.wallet_balance_xaf || 0}
            transactions={state.transactions}
            onAddFunds={() => state.setShowRechargeSheet(true)}
            onTransactionClick={() => {}}
          />
        )}

        {/* AP Detail Bottom Sheet */}
        {state.selectedAP && state.activeTab === "map" && (
          <APDetailSheet
            ap={state.selectedAP}
            plans={state.plans.filter(p => p.is_active)}
            onClose={() => state.setSelectedAP(null)}
            onBuyBundle={(plan) => {
              state.setSelectedPlan(plan)
              state.setShowBundlePurchaseConfirm(true)
            }}
            onResume={() => {
              if (state.selectedAP) {
                state.resumeSession(state.selectedAP)
              }
            }}
            onAddFunds={() => {
              state.setSelectedAP(null)
              state.setShowRechargeSheet(true)
            }}
            walletBalance={state.user?.wallet_balance_xaf || 0}
            hasResumableBundle={!!state.activeBundle && state.remainingMinutes > 0 && (!state.activeSegment || sessionPaused)}
            resumableMinutes={state.remainingMinutes}
            isEligibleForTrial={!state.user?.first_trial_used_at}
            isConnected={state.activeSegment?.ap_id === state.selectedAP.id && !sessionPaused}
          />
        )}
      </main>

      {/* Bottom Navigation */}
      <BottomNavigation
        activeTab={state.activeTab}
        onTabChange={(tab) => {
          state.setActiveTab(tab)
          state.setSelectedAP(null)
        }}
        walletBalance={state.user?.wallet_balance_xaf || 0}
      />

      {/* Side Menu */}
      <SideMenu
        isOpen={state.menuOpen}
        onClose={() => state.setMenuOpen(false)}
        hasActiveSession={!!state.activeSegment}
        user={state.user ? {
          name: state.user.full_name,
          email: state.user.email,
          phone: state.user.phone,
          referralCode: state.user.referral_code,
        } : null}
        onNavigate={(screen) => {
          if (
            screen === "rewards" ||
            screen === "profile" ||
            screen === "settings" ||
            screen === "help" ||
            screen === "gifts" ||
            screen === "usage"
          ) {
            state.setCurrentScreen(screen)
          }
          state.setMenuOpen(false)
        }}
        onLogout={() => {
          state.logout()
          state.setMenuOpen(false)
        }}
      />

      {/* Recharge Sheet */}
      {state.showRechargeSheet && (
        <RechargeSheet
          onClose={state.closeRechargeSheet}
          onRecharge={state.rechargeWallet}
          userPhone={state.rechargeDraft?.phone ?? state.user?.phone ?? ""}
            initialAmount={state.rechargeDraft?.amountXaf}
            initialProvider={state.rechargeDraft?.method}
        />
      )}

      {/* Recharge Progress Modal — drives the user through init / USSD / confirmed / failed / timeout */}
      <RechargeProgressModal
        open={!!state.pendingRecharge}
        status={state.pendingRecharge?.status ?? "initiating"}
        amountXaf={state.pendingRecharge?.amountXaf ?? 0}
        method={state.pendingRecharge?.method ?? "mtn"}
        startedAt={state.pendingRecharge?.startedAt ?? null}
        onClose={state.closePendingRecharge}
        onRetry={state.retryPendingRecharge}
      />

      {/* Purchase Confirm Sheet */}
      {state.showBundlePurchaseConfirm && state.selectedPlan && state.selectedAP && (
        <PurchaseConfirmSheet
          plan={state.selectedPlan}
          ap={state.selectedAP}
          walletBalance={state.user?.wallet_balance_xaf || 0}
          onClose={() => {
            state.setShowBundlePurchaseConfirm(false)
            state.setSelectedPlan(null)
          }}
          onConfirm={() => {
            if (state.selectedPlan && state.selectedAP) {
              state.purchaseBundle(state.selectedPlan, state.selectedAP)
            }
          }}
        />
      )}
    </MobileShell>
  )
}
