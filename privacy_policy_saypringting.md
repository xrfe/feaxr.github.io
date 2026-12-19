# Say Printing Privacy Policy

**Effective December 19, 2026**

FEAXR AI provides Say Anything to AI 3D Printing (Say Printing) for Android (`com.feaxr.sayprinting`). This policy explains what the app processes, where information goes and how you can remove it. For privacy questions or requests, email [info@feaxr.com](mailto:info@feaxr.com).

## What stays on your device

You can use Say Printing without creating a FEAXR AI account. The app builds, previews, checks and slices models on your device. It stores settings, the current design, saved projects, thumbnails, model geometry, print profiles and print history in app storage. History can include job names, times, status, printer details and material estimates. The app also creates temporary files for slicing, previews and exports.

Say Printing does not send your project library to a FEAXR AI server. This version contains no advertising or third-party analytics SDK. FEAXR AI does not sell personal information or use designs for targeted advertising.

## Optional AI features

- **Offline templates and local AI.** Templates run on your device. If you choose LiteRT-LM, the app copies the model file you select into private storage and runs generation locally. It does not send those requests to a cloud AI provider. Voice input is handled separately.
- **Cloud AI.** If you choose OpenAI, Anthropic Claude or Google Gemini, the app connects directly to the provider over HTTPS. It uses your API key to request available models and generate designs. Generation sends the selected model identifier, your typed or transcribed request and modeling instructions. Edits can include your current design commands and dimensions. Automatic corrections may send the previous output and validation feedback. The provider receives network information such as your IP address and may associate requests with your API account.
- **Your choice.** Switch to offline templates or a local model in Settings → AI generation to avoid cloud generation. Avoid including sensitive or confidential information in cloud prompts. Provider processing and retention depend on the service and your agreement. See [OpenAI](https://openai.com/policies/privacy-policy/), [Anthropic](https://www.anthropic.com/legal/privacy) and [Google](https://policies.google.com/privacy).

## Microphone and camera

**Voice input.** When you choose to speak, the app uses Android speech recognition or the system speech input screen to turn audio into text. The selected speech service may process speech online under its own terms. Say Printing does not save audio recordings. The resulting text is used like a typed request, including when cloud AI is selected. You can type instead.

**Augmented reality.** AR preview uses the phone camera and motion sensors to find surfaces and place the model in your surroundings. This feature uses Google Play Services for AR (ARCore), provided by Google and governed by the [Google Privacy Policy](https://policies.google.com/privacy). Say Printing does not save AR video or send camera images to AI providers. You can use the ordinary 3D viewer without camera permission.

## Local network, printers and monitoring

When you open printer setup, the app uses local Wi-Fi discovery messages and may contact a previously saved address. It processes responses such as device names, IP addresses, ports, models, supported services and serial numbers. It uses these to identify printers and reconnect to matching saved devices.

The app uses printer credentials to connect and retrieve status. When connected, it may poll the printer while the app is visible, including on other screens. Status can include job names, temperatures, progress and estimated times. When you choose to upload or control a print, the app sends the relevant G-code, file information or command to the selected printer or host. A printer or host may keep its own copies and logs.

If you enable printer camera preview, the app requests images from the configured printer host and displays them in memory. It does not record the feed. This is separate from the phone camera used for AR.

Printer connections and camera feeds can use unencrypted HTTP. People with access to the network may be able to observe sensitive information, including printer credentials or print files. Use a trusted private network.

## Files, security and retention

- **Credentials.** Saved AI keys and printer connection credentials are encrypted on the device using an Android Keystore key. The app disables Android app backup. Use **Forget key** in AI settings or forget the saved printer connection to remove saved credentials. Disconnecting alone does not erase them. Revoke a key with its provider if it may have been exposed.
- **Projects and history.** Saved entries remain until you delete them from Library or clear app storage. The app removes temporary files as it finishes tasks and periodically clears older working files. Settings and imported models persist until changed or removed. Use **Remove local copy** in AI settings to delete an imported model from the app.
- **Exports.** When you save 3MF or G-code, Android writes it to the location you select. A selected cloud storage service may receive the file. Removing an app project does not delete exported files, original imports, copies on a printer or information already received by an external service.
- **Device controls.** You can revoke microphone, camera and available local network permissions in Android settings. You can clear app storage or uninstall Say Printing to remove its local data. Contact the relevant provider or printer administrator to manage external copies.
- **Support.** If you email FEAXR AI, we use the address, message and any attachments to handle your request. We keep correspondence as needed to resolve the request and meet legal obligations. Do not send API keys, printer codes or private designs.

## Questions and changes

Contact [info@feaxr.com](mailto:info@feaxr.com) to ask about this policy or request access, correction or deletion of information held by FEAXR AI. We cannot retrieve projects stored only on your device. We will update this policy and its effective date when our practices change.
