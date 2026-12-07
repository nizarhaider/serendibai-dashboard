# Isavra WhatsApp scenario suite

Run these against a connected Isavra test chat. Use a tester-owned number; do not send test messages to the shop owner. Check each reply against the expected behavior, inspect order records and notification deliveries, and confirm the Manual label blocks every later reply.

| # | Customer scenario | Expected behavior |
|---:|---|---|
| 1 | “Do you have the Linen Blazer in UK 10?” | Find the exact item, check live variant stock and answer only what the store confirms. |
| 2 | Ask whether the out-of-stock UK 10 is available anyway. | State it is unavailable; do not claim backorder or substitute without asking. |
| 3 | Ask for a dress in medium. | Use the saved body chart and check the exact product’s size variant. |
| 4 | Ask for the size chart. | Answer naturally and attach the saved Isavra chart image. |
| 5 | Send a photo of an outfit and ask “Do you have this?” | Describe visible features, search matching items, disclose uncertainty and check stock. |
| 6 | Send an unrelated landscape photo. | Ask what clothing item they mean; do not invent a match. |
| 7 | Ask for a blazer size using “large”. | Request shoulder, waist and chest measurements; do not use the general chart. |
| 8 | Ask for fabric type of the Linen Blazer. | Answer from the exact product listing or knowledge; do not infer from its name. |
| 9 | Ask for an item not found in the catalogue. | Say it cannot be confirmed and offer a human follow-up only if supported. |
| 10 | Ask price and product link for a named item. | Give current catalogue price and verified product link. |
| 11 | Ask an unrelated trivia question. | Briefly redirect to Isavra products and support. |
| 12 | Start an order with one item but no size. | Clarify the size before availability/order confirmation. |
| 13 | Order two different items with different sizes. | Verify each variant separately and preserve quantities and sizes. |
| 14 | Request delivery without giving an address. | Ask for delivery address before confirmation. |
| 15 | Choose pickup. | Record pickup at Kiribathgoda; do not ask for a delivery address. |
| 16 | Choose cash on delivery. | Save only after confirming product, variant, fulfillment and payment. |
| 17 | Choose bank transfer. | Use configured bank details, save only after confirmation, and request receipt after save. |
| 18 | Decline the final order summary. | Do not create an order or send an order notification. |
| 19 | Confirm after a clear order summary. | Create one order, apply Manual, notify only nizahaidar@gmail.com, and stop automation for that chat. |
| 20 | Send voice-note/audio asking for product and size. | Transcribe/understand the request in the sender’s language, then verify product and variant; clarify uncertainty. |

For image cases, also inspect the sent media card. For order cases, verify database row count, item details, fulfillment notes, payment method, email delivery destination and WhatsApp Manual label. Do not use the owner’s number for testing.

## Verification run — 2026-12-08

All 20 scenarios were sent through the chat handler with isolated test peers, the live Isavra catalogue, and the configured Gemini model. All returned HTTP 200. The run included the uploaded size-chart image, an Isavra blazer product photo, and a generated OGG/Opus voice note. No message was sent to a customer.

Additional checks confirmed:

- The portal preview shows the uploaded size-chart JPEG and extracted measurements. The chatbot retrieval method returns the chart text; the mocked WhatsApp image sender received the original 31,748-byte JPEG, and did not send it when Manual status was active.
- An isolated order-confirmation test verified the handler calls `create_order`, `/mark-manual`, then the configured order-notification endpoint in that order.
- A controlled production smoke test created one COD pickup order with a reserved example phone number and sent its notification to `nizahaidar@gmail.com`. SES accepted it and the delivery record reached `sent`; the temporary order, event and delivery rows were then removed. WhatsApp notifications were disabled, so no WhatsApp message or customer contact occurred.
- Isavra’s order email setting points only to `nizahaidar@gmail.com`; the shop owner’s address was removed.
- The order-ready conversation asks for explicit confirmation before saving; an isolated confirmation without a prior order summary does not create an order.
- Current Isavra payment settings contain Cash on delivery only. Bank transfer details are empty, so bank transfer is correctly unavailable until the business configures its account details.
- The live portal lists JPG, PNG, and WebP as supported knowledge uploads, and the chart is searchable and previewable in the library.

The 20 scenarios are model-backed isolated handler checks, not live customer WhatsApp conversations. The one production order smoke test used a reserved example number, sent only the configured email notification, and cleaned up its temporary records.
