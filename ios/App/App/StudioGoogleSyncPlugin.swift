import Capacitor
import GoogleSignIn
import UIKit

@objc(StudioGoogleSyncPlugin)
final class StudioGoogleSyncPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "StudioGoogleSyncPlugin"
    let jsName = "StudioGoogleSync"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise)
    ]
    private let driveScope = "https://www.googleapis.com/auth/drive.appdata"
    private var request = UUID()

    @objc func authorize(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let clientID = call.getString("clientId"), !clientID.isEmpty,
                  let presenter = self.bridge?.viewController else {
                call.reject("Google Sync is not configured for this iOS build.")
                return
            }
            let signIn = GIDSignIn.sharedInstance
            signIn.configuration = GIDConfiguration(clientID: clientID)
            let interactive = call.getBool("interactive") ?? false
            let request = UUID()
            self.request = request
            if let user = signIn.currentUser {
                self.authorized(user, presenting: presenter, interactive: interactive, request: request, call: call)
            } else if interactive {
                signIn.signIn(withPresenting: presenter, hint: call.getString("account"), additionalScopes: [self.driveScope]) { result, _ in
                    guard self.request == request, let user = result?.user else {
                        call.reject("Google sign-in was closed or access was declined.")
                        return
                    }
                    self.authorized(user, presenting: presenter, interactive: true, request: request, call: call)
                }
            } else {
                signIn.restorePreviousSignIn { user, _ in
                    guard self.request == request, let user else {
                        call.reject("Reconnect your Google account to sync.")
                        return
                    }
                    self.authorized(user, presenting: presenter, interactive: false, request: request, call: call)
                }
            }
        }
    }

    private func authorized(_ user: GIDGoogleUser, presenting: UIViewController, interactive: Bool,
                            request: UUID, call: CAPPluginCall) {
        if user.grantedScopes?.contains(driveScope) == true {
            resolveToken(user, request: request, call: call)
        } else if interactive {
            user.addScopes([driveScope], presenting: presenting) { result, _ in
                guard self.request == request, let user = result?.user,
                      user.grantedScopes?.contains(self.driveScope) == true else {
                    call.reject("Google Drive access is required to sync.")
                    return
                }
                self.resolveToken(user, request: request, call: call)
            }
        } else {
            call.reject("Reconnect your Google account to sync.")
        }
    }

    private func resolveToken(_ user: GIDGoogleUser, request: UUID, call: CAPPluginCall) {
        user.refreshTokensIfNeeded { refreshed, _ in
            guard self.request == request, let token = refreshed?.accessToken else {
                call.reject("Reconnect your Google account to sync.")
                return
            }
            call.resolve([
                "token": token.tokenString,
                "expiresAt": (token.expirationDate ?? Date().addingTimeInterval(300)).timeIntervalSince1970 * 1000
            ])
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.request = UUID()
            GIDSignIn.sharedInstance.signOut()
            call.resolve()
        }
    }
}
