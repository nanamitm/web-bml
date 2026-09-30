const path = require('path');
const webpack = require('webpack')

module.exports = {
    entry: {
        web_bml: './index.ts',
    },
    output: {
        path: path.resolve(__dirname, 'dist'),
        filename: '[name].js',
        library: {
            name: '[name]',
            type: 'umd',
        },
    },
    module: {
        rules: [
            {
                test: /\.tsx?$/,
                use: 'ts-loader',
            },
            {
                test: /\.js?$/,
                extractSourceMap: true,
            },
        ],
    },
    resolve: {
        extensions: [
            '.ts', '.js', '.tsx'
        ],
    },
    devtool: 'source-map',
    ignoreWarnings: [/Failed to parse source map/],
};

if (process.env.NODE_ENV == null) {
    module.exports.mode = "development";
}
