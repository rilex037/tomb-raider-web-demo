import { main } from './replay';
main(process.argv[2], process.argv[3]).then(async (r) => {
  console.log('ok');
});
