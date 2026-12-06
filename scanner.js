const { google } = require('googleapis');

const SPREADSHEET_ID = process.env.SPREADSHEET_ID;
const SHEET_NAME = 'Wallet Database';

// Setup Google Sheets Auth
const auth = new google.auth.GoogleAuth({
  credentials: JSON.parse(process.env.GCP_CREDENTIALS),
  scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const sheets = google.sheets({ version: 'v4', auth });

const satToBtc = (sat) => sat / 1e8;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Helper: Fetch all addresses in one bulk request with retry
async function fetchBulkBalances(addresses, maxRetries = 3) {
  const url = `https://blockchain.info/balance?active=${addresses.join('|')}`;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'BTC-Hybrid-Scanner/1.0' }
      });

      if (response.status === 200) {
        return { status: 200, data: await response.json() };
      } else if (response.status === 429) {
        console.log(`[429 Rate Limit] Pausing 5s before retrying bulk request...`);
        await sleep(5000);
        continue;
      } else {
        return { status: response.status, error: `HTTP ${response.status}` };
      }
    } catch (err) {
      if (attempt === maxRetries) return { status: 500, error: err.message };
      await sleep(3000);
    }
  }
  return { status: 429, error: 'Max retries exceeded' };
}

async function scanWallets() {
  console.log(`[${new Date().toISOString()}] Starting bulk scan cycle...`);

  try {
    // 1. Read all rows from the sheet
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_NAME}!A2:N100`, // Assuming 99 rows of data
    });

    const rows = res.data.values;
    if (!rows || rows.length === 0) return console.log('No data found.');

    // 2. Extract all valid addresses
    const addresses = [];
    const rowMap = []; // Maps each address to its row index

    rows.forEach((row, index) => {
      const address = row[2]; // Column C is BTC Address
      if (address && address.trim()) {
        addresses.push(address.trim());
        rowMap.push(index);
      }
    });

    if (addresses.length === 0) return console.log('No valid addresses found.');

    // 3. Fetch all balances in ONE bulk request
    console.log(`Fetching bulk balances for ${addresses.length} addresses...`);
    const result = await fetchBulkBalances(addresses);

    if (result.status !== 200) {
      console.error(`Bulk fetch failed: ${result.error}`);
      return;
    }

    const bulkData = result.data;
    const scanTime = new Date().toISOString().replace('T', ' ').substring(0, 19);

    // 4. Update each row with the bulk data
    for (let i = 0; i < addresses.length; i++) {
      const address = addresses[i];
      const rowIndex = rowMap[i];
      const row = rows[rowIndex];

      const addrInfo = bulkData[address];
      let confirmed = 0;
      let unconfirmed = 0; // Blockchain.com bulk API does not return unconfirmed balance
      let total = 0;
      let status = 'Empty';
      let errorMsg = '';

      if (addrInfo) {
        confirmed = satToBtc(addrInfo.final_balance);
        total = confirmed + unconfirmed;

        if (total > 0) {
          status = 'Active'; // Unconfirmed balance is not available in this endpoint
        }
      } else {
        errorMsg = 'Address not found in bulk response';
      }

      // Update row arrays
      rows[rowIndex][5] = total;               // F: Total Balance
      rows[rowIndex][6] = confirmed;           // G: Confirmed Balance
      rows[rowIndex][7] = unconfirmed;         // H: Unconfirmed Balance
      rows[rowIndex][9] = scanTime;            // J: Last Scanned
      rows[rowIndex][10] = status;             // K: Wallet Status
      rows[rowIndex][13] = errorMsg;           // N: Error Message
    }

    // 5. Write everything back to Google Sheets in ONE update call
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_NAME}!A2:N${rows.length + 1}`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: rows },
    });

    console.log(`[${new Date().toISOString()}] Bulk scan complete! Updated ${addresses.length} rows.`);

  } catch (error) {
    console.error('Error during bulk scan:', error);
  }
}

scanWallets();
