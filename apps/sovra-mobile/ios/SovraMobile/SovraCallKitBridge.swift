import Foundation
import CallKit
import AVFoundation

/// Native iOS CallKit bridge for end-to-end encrypted WebRTC P2P voice/video calls.
@objc(SovraCallKitBridge)
public final class SovraCallKitBridge: NSObject, CXProviderDelegate {

    private let provider: CXProvider
    private let callController = CXCallController()
    private var activeCalls: [String: UUID] = [:]

    public override init() {
        let config = CXProviderConfiguration(localizedName: "Sovra")
        config.supportsVideo = true
        config.maximumCallGroups = 1
        config.maximumCallsPerCallGroup = 2
        config.supportedHandleTypes = [.generic]
        self.provider = CXProvider(configuration: config)
        super.init()
        self.provider.setDelegate(self, queue: nil)
    }

    @objc
    public static func requiresMainQueueSetup() -> Bool {
        return true
    }

    @objc(reportIncomingCall:callerHandle:hasVideo:resolver:rejecter:)
    public func reportIncomingCall(
        _ callId: String,
        callerHandle: String,
        hasVideo: Bool,
        resolver: @escaping (Any?) -> Void,
        rejecter: @escaping (String, String, Error?) -> Void
    ) {
        let uuid = UUID(uuidString: callId) ?? UUID()
        activeCalls[callId] = uuid

        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: callerHandle.isEmpty ? "Sovra Peer" : callerHandle)
        update.hasVideo = hasVideo
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false

        provider.reportNewIncomingCall(with: uuid, update: update) { err in
            if let err = err {
                self.activeCalls.removeValue(forKey: callId)
                rejecter("ERR_CALLKIT_INCOMING", err.localizedDescription, err)
            } else {
                resolver(["ok": true, "callUuid": uuid.uuidString])
            }
        }
    }

    @objc(endCall:resolver:rejecter:)
    public func endCall(
        _ callId: String,
        resolver: @escaping (Any?) -> Void,
        rejecter: @escaping (String, String, Error?) -> Void
    ) {
        let uuid = activeCalls.removeValue(forKey: callId) ?? UUID(uuidString: callId) ?? UUID()
        let endAction = CXEndCallAction(call: uuid)
        let tx = CXTransaction(action: endAction)
        callController.request(tx) { err in
            if let err = err {
                rejecter("ERR_CALLKIT_END", err.localizedDescription, err)
            } else {
                resolver(["ok": true, "ended": uuid.uuidString])
            }
        }
    }

    public func providerDidReset(_ provider: CXProvider) {
        activeCalls.removeAll()
    }

    public func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        try? AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth])
        try? AVAudioSession.sharedInstance().setActive(true)
        action.fulfill()
    }

    public func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        action.fulfill()
    }
}
