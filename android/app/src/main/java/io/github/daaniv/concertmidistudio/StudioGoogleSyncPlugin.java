package io.github.daaniv.concertmidistudio;

import android.accounts.Account;
import android.app.Activity;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import java.util.List;

@CapacitorPlugin(name = "StudioGoogleSync")
public class StudioGoogleSyncPlugin extends Plugin {
    private static final String DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";

    private ActivityResultLauncher<IntentSenderRequest> launcher;
    private PluginCall pending;
    private String accessToken;

    @PluginMethod
    public void authorize(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (pending != null) {
                call.reject("Google sign-in is already open.");
                return;
            }
            pending = call;
            AuthorizationRequest.Builder request = AuthorizationRequest.builder()
                .setRequestedScopes(List.of(new Scope(DRIVE_SCOPE)));
            String account = call.getString("account");
            if (account != null && account.contains("@")) request.setAccount(new Account(account, "com.google"));
            Identity.getAuthorizationClient(getActivity()).authorize(request.build())
                .addOnSuccessListener(result -> {
                    if (pending != call) return;
                    if (!result.hasResolution()) {
                        complete(result);
                    } else if (!Boolean.TRUE.equals(call.getBoolean("interactive")) || result.getPendingIntent() == null) {
                        reject("Reconnect your Google account to sync.");
                    } else {
                        if (launcher == null) {
                            launcher = getActivity().getActivityResultRegistry().register(
                                "studio-google-sync-consent",
                                new ActivityResultContracts.StartIntentSenderForResult(), this::handleConsent);
                        }
                        try {
                            launcher.launch(new IntentSenderRequest.Builder(result.getPendingIntent().getIntentSender()).build());
                        } catch (RuntimeException error) {
                            reject("Google sign-in could not open.");
                        }
                    }
                })
                .addOnFailureListener(error -> {
                    if (pending == call) reject("Google authorization failed. Check Play services and your Google Sync test account.");
                });
        });
    }

    private void handleConsent(ActivityResult activityResult) {
        Intent data = activityResult.getData();
        if (activityResult.getResultCode() != Activity.RESULT_OK || data == null) {
            reject("Google sign-in was cancelled or access was declined.");
            return;
        }
        try {
            complete(Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(data));
        } catch (ApiException error) {
            reject("Google Drive access could not be granted.");
        }
    }

    private void complete(AuthorizationResult result) {
        String token = result.getAccessToken();
        if (token == null || !result.getGrantedScopes().contains(DRIVE_SCOPE)) {
            reject("Google Drive access is required to sync.");
            return;
        }
        PluginCall call = pending;
        pending = null;
        if (call == null) return;
        accessToken = token;
        JSObject response = new JSObject();
        response.put("token", token);
        response.put("expiresAt", System.currentTimeMillis() + 55 * 60 * 1000);
        call.resolve(response);
    }

    private void reject(String message) {
        PluginCall call = pending;
        pending = null;
        if (call != null) call.reject(message);
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            reject("Google sign-in was closed.");
            String token = accessToken;
            accessToken = null;
            if (token == null) {
                call.resolve();
                return;
            }
            Identity.getAuthorizationClient(getActivity())
                .clearToken(ClearTokenRequest.builder().setToken(token).build())
                .addOnCompleteListener(result -> call.resolve());
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (launcher != null) launcher.unregister();
        pending = null;
        accessToken = null;
    }
}
