/**
 * Database Reset Script
 * This script connects to the MongoDB database and drops all collections
 * to provide a clean slate for development/testing.
 */

/* eslint-disable @typescript-eslint/no-require-imports */
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const path = require('path');

// Load environment variables from .env.local
dotenv.config({ path: path.resolve(__dirname, '../.env.local') });

const KEYVAULT_DATABASE_URL = process.env.KEYVAULT_DATABASE_URL;

if (!KEYVAULT_DATABASE_URL) {
    console.error('❌ Error: KEYVAULT_DATABASE_URL is not defined in .env.local');
    process.exit(1);
}

async function resetDatabase() {
    console.log('🔗 Connecting to MongoDB...');

    try {
        await mongoose.connect(KEYVAULT_DATABASE_URL);
        console.log('✅ Connected to MongoDB');

        const db = mongoose.connection.db;
        if (!db) {
            throw new Error('Database connection not established');
        }

        // Get all collections
        const collections = await db.listCollections().toArray();
        console.log(`📋 Found ${collections.length} collection(s)`);

        // Drop each collection
        for (const collection of collections) {
            const collectionName = collection.name;
            console.log(`🗑️  Dropping collection: ${collectionName}`);
            await db.dropCollection(collectionName);
        }

        console.log('✅ All collections dropped successfully!');
        console.log('🧹 Database is now clean and ready for fresh data.');

    } catch (error) {
        console.error('❌ Error resetting database:', error);
        process.exit(1);
    } finally {
        await mongoose.disconnect();
        console.log('🔌 Disconnected from MongoDB');
    }
}

resetDatabase();
