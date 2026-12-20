#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(SovraKeychainEnclave, NSObject)
RCT_EXTERN_METHOD(wrapSecretBiometric:(NSString *)secretBase64
                  reason:(NSString *)reason
                  resolver:(RCTPromiseResolveBlock)resolver
                  rejecter:(RCTPromiseRejectBlock)rejecter)
RCT_EXTERN_METHOD(unwrapSecretBiometric:(NSString *)wrappedBase64
                  reason:(NSString *)reason
                  resolver:(RCTPromiseResolveBlock)resolver
                  rejecter:(RCTPromiseRejectBlock)rejecter)
@end

@interface RCT_EXTERN_MODULE(SovraTlsPinningDelegate, NSObject)
RCT_EXTERN_METHOD(pinnedRequest:(NSString *)urlString
                  method:(NSString *)method
                  bodyBase64:(NSString *)bodyBase64
                  headers:(NSDictionary *)headers
                  resolver:(RCTPromiseResolveBlock)resolver
                  rejecter:(RCTPromiseRejectBlock)rejecter)
@end

@interface RCT_EXTERN_MODULE(SovraAppAttestModule, NSObject)
RCT_EXTERN_METHOD(attestDevice:(NSString *)challengeNonce
                  resolver:(RCTPromiseResolveBlock)resolver
                  rejecter:(RCTPromiseRejectBlock)rejecter)
RCT_EXTERN_METHOD(generateAssertion:(NSString *)keyId
                  payloadJson:(NSString *)payloadJson
                  resolver:(RCTPromiseResolveBlock)resolver
                  rejecter:(RCTPromiseRejectBlock)rejecter)
@end

@interface RCT_EXTERN_MODULE(SovraCallKitBridge, NSObject)
RCT_EXTERN_METHOD(reportIncomingCall:(NSString *)callId
                  callerHandle:(NSString *)callerHandle
                  hasVideo:(BOOL)hasVideo
                  resolver:(RCTPromiseResolveBlock)resolver
                  rejecter:(RCTPromiseRejectBlock)rejecter)
RCT_EXTERN_METHOD(endCall:(NSString *)callId
                  resolver:(RCTPromiseResolveBlock)resolver
                  rejecter:(RCTPromiseRejectBlock)rejecter)
@end
