/**
 * Import function triggers from their respective submodules:
 *
 * const {onCall} = require("firebase-functions/v2/https");
 * const {onDocumentWritten} = require("firebase-functions/v2/firestore");
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */

const {setGlobalOptions} = require("firebase-functions");
const {onRequest} = require("firebase-functions/https");
const {defineSecret} = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");

// For cost control, you can set the maximum number of containers that can be
// running at the same time. This helps mitigate the impact of unexpected
// traffic spikes by instead downgrading performance. This limit is a
// per-function limit. You can override the limit for each function using the
// `maxInstances` option in the function's options, e.g.
// `onRequest({ maxInstances: 5 }, (req, res) => { ... })`.
// NOTE: setGlobalOptions does not apply to functions using the v1 API. V1
// functions should each use functions.runWith({ maxInstances: 10 }) instead.
// In the v1 API, each function can only serve one request per container, so
// this will be the maximum concurrent request count.
setGlobalOptions({ maxInstances: 10 });

admin.initializeApp();

const flutterwaveSecretHash = defineSecret("FLUTTERWAVE_SECRET_HASH");

exports.flutterwaveWebhook = onRequest(
    {secrets: [flutterwaveSecretHash]},
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).send("Method not allowed");
        return;
      }

      const expectedHash = flutterwaveSecretHash.value();
      const receivedHash = request.get("verif-hash");

      if (!expectedHash || receivedHash !== expectedHash) {
        logger.warn("Rejected Flutterwave webhook with invalid hash");
        response.status(401).send("Unauthorized");
        return;
      }

      const event = request.body || {};
      const data = event.data || {};
      const status = String(data.status || "").toLowerCase();

      if (event.event !== "charge.completed" || status !== "successful") {
        logger.info("Ignored Flutterwave webhook", {
          event: event.event,
          status: data.status,
        });
        response.status(200).send("Ignored");
        return;
      }

      const transactionId = String(data.id || data.transaction_id || "");
      const txRef = String(data.tx_ref || "");
      const docId = transactionId || txRef || `webhook-${Date.now()}`;
      const customer = data.customer || {};

      await admin.firestore().collection("donations").doc(docId).set({
        provider: "flutterwave",
        name: customer.name || data.customer_name || "",
        email: customer.email || data.customer_email || "",
        phone: customer.phone_number || data.customer_phone || "",
        amount: Number(data.amount || 0),
        currency: data.currency || "USD",
        status: "successful",
        transactionId,
        txRef,
        flutterwaveEvent: event.event,
        verifiedByWebhook: true,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});

      logger.info("Saved Flutterwave donation webhook", {
        transactionId,
        txRef,
      });

      response.status(200).send("OK");
    },
);

